import { getSheetsClient, resolveSheetYear } from "./client";

/**
 * Khóa ghi khi GAS đang chốt năm & cắt dữ liệu (YearClose.gs):
 *  - Cờ `Freeze_Vercel` (TRUE/FALSE) trong sheet System_Config của file hiện hành
 *    (GOOGLE_SHEETS_SPREADSHEET_ID). Cache 10 giây. FAIL-CLOSED: không đọc được cờ (lỗi API) => chặn ghi;
 *    chỉ khi chưa có sheet System_Config mới coi là không khóa.
 *  - `GOOGLE_SHEETS_READONLY_YEARS` (vd "2026" hoặc "2025,2026"): các năm đã lưu trữ, chỉ xem.
 * Chỉ chặn GHI; đọc luôn bình thường.
 */
const CONFIG_SHEET = "System_Config";
const FLAG_KEY = "freeze_vercel";
const TTL_MS = 10_000;

let cache: { at: number; frozen: boolean } | null = null;

export class SheetsWriteBlockedError extends Error {
  code: "SYSTEM_FROZEN" | "YEAR_READONLY";
  status = 423;
  constructor(code: "SYSTEM_FROZEN" | "YEAR_READONLY", message: string) {
    super(message);
    this.code = code;
    this.name = "SheetsWriteBlockedError";
  }
}

function readonlyYears(): Set<number> {
  return new Set(
    String(process.env.GOOGLE_SHEETS_READONLY_YEARS ?? "")
      .split(/[,;\s]+/)
      .map((x) => Number(x))
      .filter((n) => Number.isFinite(n) && n >= 2000)
  );
}

function isTruthy(v: unknown): boolean {
  const s = String(v ?? "").trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes";
}

type FrozenState = "open" | "frozen" | "unknown";

function isMissingSheetError(err: unknown): boolean {
  const e = err as { code?: number | string; message?: string } | undefined;
  const msg = String(e?.message ?? "");
  return /unable to parse range/i.test(msg) || /not found/i.test(msg) && /System_Config/i.test(msg);
}

async function readFrozen(): Promise<FrozenState> {
  const id = String(process.env.GOOGLE_SHEETS_SPREADSHEET_ID ?? "").trim();
  if (!id) return "open";
  const now = Date.now();
  if (cache && now - cache.at < TTL_MS) return cache.frozen ? "frozen" : "open";
  try {
    const res = await getSheetsClient().spreadsheets.values.get({
      spreadsheetId: id,
      range: `${CONFIG_SHEET}!A:B`,
      valueRenderOption: "UNFORMATTED_VALUE",
    });
    let frozen = false;
    for (const row of res.data.values ?? []) {
      if (String(row[0] ?? "").trim().toLowerCase() === FLAG_KEY) frozen = isTruthy(row[1]);
    }
    cache = { at: now, frozen };
    return frozen ? "frozen" : "open";
  } catch (err) {
    // Chưa có sheet System_Config => hệ thống chưa từng cấu hình chốt năm => không khóa.
    if (isMissingSheetError(err)) {
      cache = { at: now, frozen: false };
      return "open";
    }
    // Lỗi khác (mạng, quota, quyền): KHÔNG xác định được trạng thái khóa => fail-closed, không cache.
    return "unknown";
  }
}

/** Gọi đầu mọi hàm GHI Google Sheets. */
export async function assertSheetWritable(year?: number): Promise<void> {
  const y = resolveSheetYear(year);
  if (readonlyYears().has(y)) {
    throw new SheetsWriteBlockedError("YEAR_READONLY", `Năm ${y} đã lưu trữ, chỉ được xem.`);
  }
  const state = await readFrozen();
  if (state === "frozen") {
    throw new SheetsWriteBlockedError(
      "SYSTEM_FROZEN",
      "Hệ thống đang chốt năm, tạm thời chưa ghi được. Vui lòng thử lại sau ít phút."
    );
  }
  if (state === "unknown") {
    throw new SheetsWriteBlockedError(
      "SYSTEM_FROZEN",
      "Không xác định được trạng thái khóa hệ thống nên tạm chặn ghi. Vui lòng thử lại sau ít phút."
    );
  }
}
