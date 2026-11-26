import { yearOfDate } from "./date";

/**
 * Quy tắc "một dòng chi tiết (CT) thuộc chế độ xem năm Y".
 *
 * Trước đây chỉ giữ dòng có NgayDatHang đúng năm Y, nên khi sang năm mới
 * (cùng một file còn đơn đặt năm trước) các đơn đặt Y-1 mà nhận/giao trong Y
 * bị ẩn hẳn. Quy tắc mới (đơn đặt trước Y vẫn hiện nếu còn việc trong Y):
 *   - đặt đúng năm Y                      → hiện (như cũ)
 *   - đặt sau Y                           → ẩn (như cũ)
 *   - đặt trước Y và NgayNhanHang trong Y → hiện
 *   - đặt năm Y-1 và xe còn dở dang       → hiện (NEW/ORDERED/RECEIVED/DELIVERING)
 * Không parse được ngày đặt → hiện (như cũ).
 */
const OPEN_DETAIL_STATUS = new Set(["NEW", "ORDERED", "RECEIVED", "DELIVERING"]);

export function detailInYearView(
  d: { orderDate?: string; receivedDate?: string; status?: string },
  year: number
): boolean {
  const oy = yearOfDate(String(d.orderDate || ""));
  if (oy === null || oy === year) return true;
  if (oy > year) return false;
  const ry = d.receivedDate ? yearOfDate(String(d.receivedDate)) : null;
  if (ry === year) return true;
  return oy === year - 1 && OPEN_DETAIL_STATUS.has(String(d.status || ""));
}
