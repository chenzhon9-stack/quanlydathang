/**
 * Chỉ MỘT tài khoản được dùng chức năng xuất Excel tab Giao hàng:
 * thấy "Bộ cột xuất" + nút "Xuất Excel" (tab Giao hàng) và thẻ "Chặn xuất Excel tab Giao hàng" (tab Hệ thống).
 * Dùng chung cho UI (ẩn nút) và API (chặn thật) — module thuần, không import gì.
 */
/**
 * Có thể ghi đè bằng biến NEXT_PUBLIC_EXPORT_OWNER_EMAIL (đặt trên Vercel rồi REDEPLOY — Next nhúng giá trị lúc build,
 * nên cả giao diện lẫn API đều dùng cùng một giá trị). Không đặt thì giữ giá trị mặc định cũ.
 * Phải viết nguyên `process.env.NEXT_PUBLIC_...` (không dùng process.env[key]) để Next nhúng được vào bundle trình duyệt.
 */
export const EXPORT_OWNER_EMAIL: string = (
  process.env.NEXT_PUBLIC_EXPORT_OWNER_EMAIL || "trungth2009@gmail.com"
)
  .trim()
  .toLowerCase();

export function isExportOwner(email: unknown): boolean {
  return String(email ?? "").trim().toLowerCase() === EXPORT_OWNER_EMAIL;
}
