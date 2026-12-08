/**
 * Lỗi đọc Google Sheets khi Sheets ĐÃ cấu hình. Repository ném lỗi này thay vì trả dữ liệu giả (mock)
 * hoặc danh sách rỗng — để API trả lỗi thật (5xx) và giao diện hiện cảnh báo, không hiện dữ liệu sai.
 * Cố ý KHÔNG có thuộc tính `code`: các route coi `err.code` là lỗi nghiệp vụ (400); lỗi này phải rơi
 * xuống nhánh lỗi hệ thống (500).
 */
export class SheetsReadError extends Error {
  sheet: string;
  constructor(sheet: string, cause?: unknown) {
    super(`Không đọc được dữ liệu từ Google Sheets (${sheet}). Vui lòng thử lại.`);
    this.name = "SheetsReadError";
    this.sheet = sheet;
    (this as { cause?: unknown }).cause = cause;
  }
}
