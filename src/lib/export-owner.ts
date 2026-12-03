/**
 * Chỉ MỘT tài khoản được dùng chức năng xuất Excel tab Giao hàng:
 * thấy "Bộ cột xuất" + nút "Xuất Excel" (tab Giao hàng) và thẻ "Chặn xuất Excel tab Giao hàng" (tab Hệ thống).
 * Dùng chung cho UI (ẩn nút) và API (chặn thật) — module thuần, không import gì.
 */
export const EXPORT_OWNER_EMAIL = "trungth2009@gmail.com";

export function isExportOwner(email: unknown): boolean {
  return String(email ?? "").trim().toLowerCase() === EXPORT_OWNER_EMAIL;
}
