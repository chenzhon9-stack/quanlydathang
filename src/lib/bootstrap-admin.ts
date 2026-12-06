/**
 * Quyết định ai được phép đăng ký khi sheet `User` còn TRỐNG (bootstrap admin đầu tiên).
 *
 * Trước đây: sheet User trống → người đăng ký đầu tiên (bất kỳ ai biết URL) thành ADMIN.
 * Nay: chỉ email trùng `BOOTSTRAP_ADMIN_EMAIL` mới được làm admin đầu tiên; biến trống
 * hoặc email khác → CHẶN hẳn việc đăng ký vào sheet trống (và ghi log để nhận ra).
 *
 * Hàm thuần (nhận `env` làm tham số) để test bằng `node --test`.
 * Khi sheet User đã có người: hành vi cũ giữ nguyên (VIEWER / Pending, chờ admin duyệt).
 */
import type { EnvLike } from "./env";

export type RegistrationDecision =
  | { kind: "bootstrap_admin" }
  | { kind: "regular" }
  | {
      kind: "blocked";
      code: "BOOTSTRAP_NOT_CONFIGURED" | "BOOTSTRAP_EMAIL_MISMATCH";
    };

export function getBootstrapAdminEmail(env: EnvLike = process.env): string {
  return String(env.BOOTSTRAP_ADMIN_EMAIL ?? "").trim().toLowerCase();
}

/**
 * @param existingUserCount số dòng User THỰC SỰ có email (đọc không cache).
 */
export function decideRegistration(
  input: { email: string; existingUserCount: number },
  env: EnvLike = process.env
): RegistrationDecision {
  if (input.existingUserCount > 0) return { kind: "regular" };

  const configured = getBootstrapAdminEmail(env);
  if (!configured) return { kind: "blocked", code: "BOOTSTRAP_NOT_CONFIGURED" };

  const email = String(input.email ?? "").trim().toLowerCase();
  if (email !== configured) {
    return { kind: "blocked", code: "BOOTSTRAP_EMAIL_MISMATCH" };
  }
  return { kind: "bootstrap_admin" };
}

/** Ẩn bớt email khi ghi log: "abc@x.com" → "a***@x.com". */
export function maskEmail(email: string): string {
  const e = String(email ?? "").trim().toLowerCase();
  const at = e.indexOf("@");
  if (at <= 0) return "***";
  return `${e[0]}***${e.slice(at)}`;
}

export const BOOTSTRAP_BLOCKED_MESSAGE =
  "Hệ thống chưa mở đăng ký tài khoản quản trị đầu tiên. Vui lòng liên hệ quản trị viên.";
