/**
 * Chính sách ĐỌC Sheets (module thuần, không phụ thuộc googleapis → test được bằng node --test):
 * - TTL cache theo sheet: danh mục ít đổi giữ lâu hơn dữ liệu giao dịch.
 * - Retry có backoff cho lỗi tạm thời (429 / 5xx / mất kết nối) — CHỈ dùng cho thao tác đọc.
 * - Single-flight: các lời gọi đồng thời cùng khóa dùng chung 1 lượt đọc đang chạy.
 */

export const DEFAULT_TTL_MS = 45_000;
export const DEFAULT_MASTER_TTL_MS = 300_000;

/**
 * Sheet danh mục: ít đổi, đọc nhiều. KHÔNG gồm User / UserRoles / RolePermissions (ảnh hưởng quyền,
 * khóa tài khoản) và KHÔNG gồm DM_GiaMua (giá mua) — các sheet đó giữ TTL mặc định.
 */
export const MASTER_SHEET_NAMES: ReadonlySet<string> = new Set([
  "DM_KhachHang",
  "DM_Xe",
  "DM_HangHoa",
  "DM_NCC",
  "DM_HinhThucVanTai",
  "DM_DonViVanTai",
  "Vung",
  "NCC_Hanghoa",
]);

function parseMs(raw: string | undefined, fallback: number): number {
  // Number("") === 0 sẽ tắt cache nhầm — chuỗi rỗng/không hợp lệ dùng giá trị mặc định.
  if (raw == null || String(raw).trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

/**
 * TTL cache (ms) cho 1 sheet. 0 = tắt cache.
 * - SHEET_CACHE_TTL_MS = 0 tắt cache cho MỌI sheet (kể cả danh mục).
 * - Danh mục dùng max(TTL chung, SHEET_CACHE_MASTER_TTL_MS).
 */
export function cacheTtlFor(
  sheetName: string,
  env: Record<string, string | undefined> = {}
): number {
  const base = parseMs(env.SHEET_CACHE_TTL_MS, DEFAULT_TTL_MS);
  if (base === 0) return 0;
  if (!MASTER_SHEET_NAMES.has(sheetName)) return base;
  const master = parseMs(env.SHEET_CACHE_MASTER_TTL_MS, DEFAULT_MASTER_TTL_MS);
  return Math.max(base, master);
}

// KHÔNG retry 429: đó là hạn mức "Read requests per minute per user" (cửa sổ 1 phút) — thử lại
// ngay chỉ tốn thêm hạn mức và không có tác dụng. 429 được xử lý bằng stale-if-error (xem pickStale).
const RETRY_STATUS = new Set([500, 502, 503, 504]);
const RETRY_NET_CODES = new Set(["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "EPIPE", "ECONNABORTED"]);

/** Lỗi tạm thời của Google Sheets API / mạng (đọc lại được an toàn). 429 (hạn mức) KHÔNG nằm trong đây. */
export function isRetryableSheetsError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const o = e as {
    code?: unknown;
    status?: unknown;
    response?: { status?: unknown };
  };
  const nums = [o.code, o.status, o.response?.status].map((v) =>
    typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v
  );
  for (const v of nums) {
    if (typeof v === "number" && RETRY_STATUS.has(v)) return true;
  }
  return typeof o.code === "string" && RETRY_NET_CODES.has(o.code);
}

/** Độ trễ trước lần thử lại thứ `attempt` (0-based): base * 3^attempt, cộng nhiễu ≤ 25%. */
export function retryDelayMs(attempt: number, baseMs: number, rand: () => number): number {
  const d = baseMs * Math.pow(3, Math.max(0, attempt));
  return Math.round(d + d * 0.25 * rand());
}

export type RetryOptions = {
  /** Số lần thử LẠI (không tính lần đầu). Mặc định 2. */
  retries?: number;
  baseMs?: number;
  sleep?: (ms: number) => Promise<void>;
  rand?: () => number;
  isRetryable?: (e: unknown) => boolean;
  onRetry?: (info: { attempt: number; delayMs: number; error: unknown }) => void;
};

export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const retries = opts.retries ?? 2;
  const baseMs = opts.baseMs ?? 300;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const rand = opts.rand ?? Math.random;
  const retryable = opts.isRetryable ?? isRetryableSheetsError;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (attempt >= retries || !retryable(e)) throw e;
      const delayMs = retryDelayMs(attempt, baseMs, rand);
      opts.onRetry?.({ attempt: attempt + 1, delayMs, error: e });
      await sleep(delayMs);
    }
  }
}

export type SingleFlight = {
  run<T>(key: string, fn: () => Promise<T>): Promise<T>;
  /** Số lượt đang chạy (để test / debug). */
  size(): number;
};

/**
 * Lời gọi đồng thời cùng `key` dùng chung 1 Promise. Xong (thành công HOẶC lỗi) thì xóa khóa
 * ngay — lỗi KHÔNG bị nhớ, lần gọi sau thử lại từ đầu.
 */
export function createSingleFlight(): SingleFlight {
  const inflight = new Map<string, Promise<unknown>>();
  return {
    run<T>(key: string, fn: () => Promise<T>): Promise<T> {
      const hit = inflight.get(key);
      if (hit) return hit as Promise<T>;
      // fn chạy ở microtask kế tiếp (sau inflight.set) nên lỗi ném đồng bộ cũng không để lại khóa mồ côi.
      const p: Promise<T> = Promise.resolve()
        .then(fn)
        .finally(() => {
          if (inflight.get(key) === p) inflight.delete(key);
        });
      inflight.set(key, p);
      return p;
    },
    size: () => inflight.size,
  };
}

/**
 * Sheet LỚN (hàng chục nghìn ô): đọc đồng thời nhiều sheet loại này làm mọi lượt đọc (kể cả sheet
 * 20 dòng) cùng chậm 11–14 giây trên 1 instance lạnh. Chỉ cho đọc từng sheet lớn một lần; sheet nhỏ
 * không bị giới hạn nên không phải chờ phía sau sheet lớn.
 */
export const HEAVY_SHEET_NAMES: ReadonlySet<string> = new Set([
  "DonHang",
  "DonHang_Chitiet",
  "Chitiet_Giaohang",
  "NCC_CongNo",
  "AuditLog",
]);

export function isHeavySheet(sheetName: string): boolean {
  return HEAVY_SHEET_NAMES.has(sheetName);
}

export const DEFAULT_HEAVY_CONCURRENCY = 1;

/**
 * Số lượt đọc sheet lớn chạy cùng lúc trong 1 instance (SHEETS_HEAVY_READ_CONCURRENCY).
 * Mặc định 1. "0" = tắt giới hạn (Infinity). Giá trị không hợp lệ → mặc định.
 */
export function heavyConcurrency(env: Record<string, string | undefined> = {}): number {
  const raw = env.SHEETS_HEAVY_READ_CONCURRENCY;
  if (raw == null || String(raw).trim() === "") return DEFAULT_HEAVY_CONCURRENCY;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) return DEFAULT_HEAVY_CONCURRENCY;
  return n === 0 ? Infinity : n;
}

export type ReadLimiter = {
  /** Chạy fn khi có chỗ (FIFO). `waitedMs` = thời gian chờ trong hàng đợi. */
  run<T>(fn: (info: { waitedMs: number }) => Promise<T>): Promise<T>;
  stats(): { active: number; queued: number };
};

/** Semaphore FIFO. max = Infinity → không giới hạn. Lỗi của fn không làm kẹt hàng đợi. */
export function createReadLimiter(max: number, now: () => number = Date.now): ReadLimiter {
  let active = 0;
  const queue: Array<() => void> = [];

  const release = () => {
    active--;
    const next = queue.shift();
    if (next) next();
  };

  return {
    run<T>(fn: (info: { waitedMs: number }) => Promise<T>): Promise<T> {
      const enqueuedAt = now();
      return new Promise<T>((resolve, reject) => {
        const start = () => {
          active++;
          const waitedMs = now() - enqueuedAt;
          Promise.resolve()
            .then(() => fn({ waitedMs }))
            .then(
              (v) => {
                release();
                resolve(v);
              },
              (e) => {
                release();
                reject(e);
              }
            );
        };
        if (active < max) start();
        else queue.push(start);
      });
    },
    stats: () => ({ active, queued: queue.length }),
  };
}

export const DEFAULT_STALE_MAX_MS = 600_000;

/** Tuổi tối đa (ms) của bản cache cũ còn được dùng khi lượt đọc mới thất bại. 0 = tắt. */
export function staleMaxMs(env: Record<string, string | undefined> = {}): number {
  return parseMs(env.SHEET_STALE_MAX_MS, DEFAULT_STALE_MAX_MS);
}

/**
 * stale-if-error: trả về dữ liệu cache đã quá TTL nhưng còn trong `staleMax` — CHỈ dùng khi lượt
 * đọc mới thất bại (429/5xx/mạng). ttlMs = 0 (cache tắt) hoặc staleMax = 0 → luôn null.
 */
export function pickStale<T>(
  entry: { at: number; rows: T } | undefined | null,
  nowMs: number,
  ttl: number,
  staleMax: number
): { rows: T; ageMs: number } | null {
  if (!entry || ttl === 0 || staleMax === 0) return null;
  const ageMs = nowMs - entry.at;
  if (ageMs < 0 || ageMs > Math.max(staleMax, ttl)) return null;
  return { rows: entry.rows, ageMs };
}
