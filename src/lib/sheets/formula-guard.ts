/**
 * Chống formula injection khi ghi Google Sheets bằng valueInputOption=USER_ENTERED.
 *
 * Với USER_ENTERED, Sheets diễn giải chuỗi bắt đầu bằng "=" (và "+", "-", "@" khi theo sau
 * không phải số) như CÔNG THỨC. Người dùng nhập "=IMPORTDATA(...)" vào ô ghi chú, biển số,
 * tên tài xế, master tạo nhanh... sẽ được Sheets thực thi.
 *
 * Cách xử lý: thêm tiền tố "'" — Sheets coi ô là văn bản và không hiển thị dấu "'".
 * API đọc (values.get) trả về văn bản KHÔNG có dấu "'", nên các chỗ so khớp theo giá trị
 * không bị ảnh hưởng.
 *
 * Module thuần (không import gì) để test được bằng `node --test`.
 */

/**
 * Số hợp lệ có dấu +/- đứng đầu: "-5", "-1,5", "-1.5", "+84912345678", "-.5".
 * Những chuỗi này KHÔNG bị escape để không làm hỏng cột số / số điện thoại.
 */
const SIGNED_NUMBER = /^[+-](\d+([.,]\d+)*|[.,]\d+)$/;

/** Ký tự điều khiển đầu chuỗi (tab / CR) — dùng để lách kiểm tra tiền tố khi dán từ Excel. */
const LEADING_CONTROL = /^[\t\r]/;

/** true nếu chuỗi sẽ bị Sheets (USER_ENTERED) hiểu là công thức. */
export function isFormulaLike(value: string): boolean {
  if (typeof value !== "string" || value === "") return false;
  if (LEADING_CONTROL.test(value)) return true;

  const s = value.trim();
  if (!s) return false;

  const c = s[0];
  if (c === "=" || c === "@") return true;

  if (c === "+" || c === "-") {
    // Chuỗi chỉ gồm một dấu "-" (giá 0 / không có giá trị) là văn bản bình thường.
    if (s === "-") return false;
    if (SIGNED_NUMBER.test(s)) return false;
    return true;
  }
  return false;
}

/**
 * Trả về chuỗi an toàn để ghi bằng USER_ENTERED.
 * Idempotent: chuỗi đã có tiền tố "'" không bị thêm lần nữa.
 */
export function neutralizeFormula(value: string): string {
  return isFormulaLike(value) ? "'" + value : value;
}
