/**
 * Chính sách kiểm tra phiên — hàm thuần (không import gì) để test bằng `node --test`.
 *
 * Ba chế độ verify (xem auth.ts → verifySession):
 *  - "write"  : route ghi. Khi Sheets lỗi và không có cache user còn hạn → TỪ CHỐI (503).
 *               Thà không ghi còn hơn ghi với tài khoản đã bị khóa / đổi mật khẩu / đổi quyền.
 *  - "read"   : route đọc. Khi Sheets lỗi: dùng cache user đã hết hạn nhưng chưa quá `graceMs`
 *               (mặc định 60 giây); quá hạn → TỪ CHỐI (503).
 *  - "legacy" : hành vi cũ của getCurrentUserVerified (dùng cho /auth/me, để một lần Sheets
 *               chập chờn không làm giao diện tưởng phiên hết hạn): cache ≤ 60 giây, nếu không thì
 *               cho qua theo chữ ký token.
 */

export type SessionMode = "write" | "read" | "legacy";

export type SessionFailCode = "AUTH_REQUIRED" | "SESSION_REVOKED" | "AUTH_UNAVAILABLE";

export type VerifyErrorDecision = "use_stale" | "deny" | "allow_token";

export const DEFAULT_READ_GRACE_MS = 60_000;
export const MAX_READ_GRACE_MS = 600_000;
export const LEGACY_GRACE_MS = 60_000;

/** Phương thức HTTP không làm thay đổi dữ liệu. */
export function isReadMethod(method: string | null | undefined): boolean {
  const m = String(method || "GET").toUpperCase();
  return m === "GET" || m === "HEAD" || m === "OPTIONS";
}

export function modeForMethod(method: string | null | undefined): SessionMode {
  return isReadMethod(method) ? "read" : "write";
}

/** Đọc AUTH_READ_STALE_GRACE_MS (ms); sai định dạng → mặc định; kẹp trong [0, 10 phút]. */
export function readGraceMs(raw: string | undefined): number {
  if (raw == null || String(raw).trim() === "") return DEFAULT_READ_GRACE_MS;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_READ_GRACE_MS;
  return Math.min(Math.floor(n), MAX_READ_GRACE_MS);
}

/**
 * Quyết định khi KHÔNG đọc được sheet User để xác minh.
 * @param staleSinceMs số ms kể từ lúc cache user hết hạn; null = không có cache.
 */
export function decideOnVerifyError(
  mode: SessionMode,
  staleSinceMs: number | null,
  readGrace: number = DEFAULT_READ_GRACE_MS
): VerifyErrorDecision {
  if (mode === "write") return "deny";
  if (mode === "read") {
    return staleSinceMs !== null && staleSinceMs <= readGrace ? "use_stale" : "deny";
  }
  // legacy
  return staleSinceMs !== null && staleSinceMs <= LEGACY_GRACE_MS ? "use_stale" : "allow_token";
}

/** "Bearer <token>" (không phân biệt hoa thường, neo đầu chuỗi) → token; không khớp → null. */
export function bearerFromHeader(header: string | null | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(.+)$/i.exec(String(header).trim());
  const t = m ? m[1].trim() : "";
  return t || null;
}

export function sessionFailure(code: SessionFailCode): {
  status: number;
  code: SessionFailCode;
  message: string;
} {
  switch (code) {
    case "AUTH_REQUIRED":
      return { status: 401, code, message: "Chưa đăng nhập" };
    case "SESSION_REVOKED":
      return {
        status: 401,
        code,
        message: "Phiên hết hạn hoặc tài khoản đã khóa / đổi mật khẩu",
      };
    case "AUTH_UNAVAILABLE":
      return {
        status: 503,
        code,
        message:
          "Hệ thống tạm thời chưa xác minh được phiên đăng nhập (Google Sheets). Chưa có thay đổi nào được lưu. Vui lòng thử lại sau ít giây.",
      };
  }
}
