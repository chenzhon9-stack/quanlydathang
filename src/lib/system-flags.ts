import { readSheetAsObjects } from "@/lib/sheets/dal";
import { SHEETS } from "@/lib/sheets/constants";

/**
 * Cờ vận hành lưu ở sheet System_Config (Key | Value) của file năm hiện hành — admin đổi ở trang Hệ thống,
 * KHÔNG cần deploy lại. Đọc có cache ngắn (TTL), admin lưu xong thì xóa cache ngay trên instance đó;
 * các instance khác nhận giá trị mới sau tối đa TTL.
 *
 * Khác với khóa ghi khi chốt năm (freeze.ts, fail-closed): đây là cờ tiện ích, lỗi đọc => coi như TẮT (fail-open).
 */
export const FLAG_DISABLE_DELIVERY_EXPORT = "DISABLE_DELIVERY_EXPORT";

const TTL_MS = 60_000;
let cache: { at: number; map: Map<string, string> } | null = null;

export function invalidateSystemFlagsCache(): void {
  cache = null;
}

export function isTruthyFlag(raw: unknown): boolean {
  return ["TRUE", "1", "YES"].includes(String(raw ?? "").trim().toUpperCase());
}

async function loadFlags(): Promise<Map<string, string>> {
  const now = Date.now();
  if (cache && now - cache.at < TTL_MS) return cache.map;
  const map = new Map<string, string>();
  try {
    const rows = await readSheetAsObjects(SHEETS.SYS_CONFIG, { noCache: true });
    for (const r of rows) {
      const k = String(r.Key ?? "").trim().toUpperCase();
      if (k) map.set(k, String(r.Value ?? "").trim());
    }
  } catch {
    // chưa có sheet / lỗi đọc: giữ giá trị gần nhất nếu có, không thì rỗng (= tắt)
    if (cache) return cache.map;
  }
  cache = { at: now, map };
  return map;
}

export async function getSystemFlag(key: string): Promise<string> {
  return (await loadFlags()).get(String(key).trim().toUpperCase()) ?? "";
}

export async function isDeliveryExportDisabled(): Promise<boolean> {
  return isTruthyFlag(await getSystemFlag(FLAG_DISABLE_DELIVERY_EXPORT));
}
