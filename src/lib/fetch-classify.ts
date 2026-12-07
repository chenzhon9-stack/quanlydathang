/**
 * Phân loại kết quả gọi API phía client — hàm thuần (không đụng fetch/localStorage)
 * để test được bằng `node --test`.
 *
 * Mục đích: màn hình TẢI dữ liệu rồi cho SỬA/LƯU phải biết "tải lỗi" khác "danh sách rỗng thật".
 * Coi lỗi tải là rỗng rồi cho Lưu có thể ghi đè/xóa dữ liệu thật (vd. savePlan xóa mềm giao hàng
 * không có trong `rows` gửi lên).
 */

export type FailureKind =
  | "unavailable" // 503 AUTH_UNAVAILABLE, 5xx, mất mạng, phản hồi không phải JSON → thử lại được
  | "auth" //        401 — phiên hết hạn / bị thu hồi
  | "forbidden" //   403 — không đủ quyền
  | "http"; //       lỗi khác (400, 404, ...)

export type FetchFailure = {
  kind: FailureKind;
  /** 0 = lỗi mạng / không đọc được phản hồi */
  status: number;
  code?: string;
  message: string;
};

export const MSG_UNAVAILABLE =
  "Hệ thống tạm thời chưa phản hồi. Vui lòng thử lại sau vài giây.";
export const MSG_AUTH = "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
export const MSG_FORBIDDEN = "Bạn không có quyền xem dữ liệu này.";

type Envelope = {
  success?: boolean;
  error?: { code?: string; message?: string };
} | null | undefined;

/**
 * @param status  HTTP status (0 nếu fetch ném lỗi mạng)
 * @param body    JSON đã parse, hoặc undefined/null nếu không parse được
 * @returns null nếu thành công (2xx + `success: true`), ngược lại mô tả lỗi
 */
export function classifyFailure(status: number, body: unknown): FetchFailure | null {
  const env = (body && typeof body === "object" ? (body as Envelope) : null) ?? null;
  const code = env?.error?.code ? String(env.error.code) : undefined;
  const apiMsg = env?.error?.message ? String(env.error.message) : "";

  if (status >= 200 && status < 300 && env && env.success === true) return null;

  if (status === 401) {
    return { kind: "auth", status, code, message: MSG_AUTH };
  }
  if (status === 403) {
    return { kind: "forbidden", status, code, message: apiMsg || MSG_FORBIDDEN };
  }
  if (
    status === 0 ||
    status === 503 ||
    code === "AUTH_UNAVAILABLE" ||
    status >= 500 ||
    !env // 2xx/4xx nhưng không phải JSON hợp lệ (vd. trang HTML của proxy)
  ) {
    return { kind: "unavailable", status, code, message: MSG_UNAVAILABLE };
  }
  // 2xx nhưng success !== true, hoặc 4xx khác
  return {
    kind: "http",
    status,
    code,
    message: apiMsg || `Yêu cầu không thành công (mã lỗi ${status}).`,
  };
}

export const MSG_WRITE_NOT_SAVED =
  "Hệ thống tạm thời chưa phản hồi — thao tác CHƯA được lưu. Vui lòng thử lại sau vài giây.";
export const MSG_WRITE_UNKNOWN =
  "Không nhận được phản hồi từ máy chủ nên chưa rõ thao tác đã được lưu hay chưa. Hãy tải lại dữ liệu để kiểm tra trước khi lưu lại.";

/**
 * Thông báo cho thao tác GHI (POST/PUT/PATCH/DELETE) thất bại.
 * Khác thao tác đọc: lỗi mạng/timeout/HTML 5xx có thể xảy ra SAU khi server đã ghi,
 * nên không được nói "chưa lưu". Chỉ 503 AUTH_UNAVAILABLE (chặn ở cổng xác thực, trước
 * khi handler chạy) mới chắc chắn là chưa ghi gì.
 */
export function describeWriteFailure(f: FetchFailure): string {
  if (f.kind === "unavailable") {
    return f.status === 503 && f.code === "AUTH_UNAVAILABLE"
      ? MSG_WRITE_NOT_SAVED
      : MSG_WRITE_UNKNOWN;
  }
  return f.message;
}
