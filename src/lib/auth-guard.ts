import type { UserContext } from "@/types";
import { getBearerToken, isAdminRole, verifySession } from "@/lib/auth";
import { error } from "@/lib/api";
import {
  modeForMethod,
  sessionFailure,
  type SessionMode,
} from "@/lib/session-policy";

export type RequireAuthResult =
  | { user: UserContext; response?: undefined }
  | { user?: undefined; response: Response };

type GuardReq = { headers: { get(name: string): string | null }; method?: string };

function failResponse(status: number, code: string, message: string): Response {
  const headers: Record<string, string> = { "content-type": "application/json" };
  // 503: báo client thử lại sau vài giây (không phải lỗi đăng nhập).
  if (status === 503) headers["Retry-After"] = "5";
  return new Response(JSON.stringify(error(code, message)), { status, headers });
}

/**
 * Cổng xác thực DUY NHẤT cho route API (trừ các route công khai: login, register, password).
 *
 *   const auth = await requireAuth(req);
 *   if (auth.response) return auth.response;
 *   const user = auth.user;
 *
 * - Luôn đọc sheet User (cache ~30 giây): tài khoản bị khóa / đổi mật khẩu bị chặn; role, quyền,
 *   quản lý được làm mới từ Sheet thay vì tin bản nhúng trong token 8 giờ.
 * - Chế độ suy ra từ HTTP method: GET/HEAD/OPTIONS = "read"; POST/PATCH/PUT/DELETE = "write".
 *   Khi Sheets lỗi: ghi → 503 AUTH_UNAVAILABLE (fail-closed); đọc → dùng cache ≤ 60 giây (đổi bằng
 *   AUTH_READ_STALE_GRACE_MS) rồi 503. 503 KHÔNG làm giao diện đăng xuất (chỉ 401 mới đăng xuất).
 * - opts.admin = true: yêu cầu ADMIN (403 PERMISSION_DENIED nếu không).
 */
export async function requireAuth(
  req: GuardReq,
  opts: { mode?: SessionMode; admin?: boolean } = {}
): Promise<RequireAuthResult> {
  const mode = opts.mode ?? modeForMethod(req.method);
  const check = await verifySession(getBearerToken(req), mode);
  if (!check.ok) {
    const f = sessionFailure(check.code);
    return { response: failResponse(f.status, f.code, f.message) };
  }
  if (opts.admin && !isAdminRole(check.user)) {
    return { response: failResponse(403, "PERMISSION_DENIED", "Chỉ ADMIN") };
  }
  return { user: check.user };
}
