/**
 * Xác minh OTP có đếm số lần sai — dùng chung cho đổi mật khẩu và đăng ký.
 * Quyết định nằm ở `@/lib/otp-attempts` (hàm thuần, có test); file này chỉ đọc/ghi sheet.
 *
 * Cột `Attempts` của tab PasswordReset cần được thêm thủ công (GAS đọc theo tên header nên không
 * bị ảnh hưởng). Chưa có cột → vẫn đếm trong bộ nhớ từng instance (yếu hơn) và ghi log cảnh báo.
 */
import { SHEETS } from "@/lib/sheets/constants";
import {
  readSheetAsObjects,
  getSheetHeaders,
  updateSheetRowByKey,
} from "@/lib/sheets/dal";
import {
  decideOtp,
  parseAttempts,
  OtpAttemptMemory,
  MAX_OTP_ATTEMPTS,
  type OtpRow,
} from "@/lib/otp-attempts";

export const MSG_OTP_INVALID = "OTP không hợp lệ hoặc đã được sử dụng.";
export const MSG_OTP_LOCKED =
  "Bạn đã nhập sai OTP quá nhiều lần. Vui lòng yêu cầu mã mới.";

const memory = new OtpAttemptMemory();
let warnedNoColumn = false;

function cell(row: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = row[k];
    if (v != null && String(v).trim() !== "") return String(v).trim();
  }
  return "";
}

function isUsed(v: unknown): boolean {
  if (v === true || v === 1) return true;
  const s = String(v ?? "").trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes" || s === "x";
}

async function hasAttemptsColumn(): Promise<boolean> {
  try {
    const headers = await getSheetHeaders(SHEETS.RESET);
    const ok = headers.some((h) => h.trim().toLowerCase() === "attempts");
    if (!ok && !warnedNoColumn) {
      warnedNoColumn = true;
      console.warn(
        "[otp] OTP_ATTEMPTS_COLUMN_MISSING — tab PasswordReset chưa có cột 'Attempts'; " +
          "chỉ đếm lần sai trong bộ nhớ từng instance (yếu). Hãy thêm cột Attempts."
      );
    }
    return ok;
  } catch {
    return false;
  }
}

export type OtpVerifyResult =
  | { ok: true; record: Record<string, string> }
  | { ok: false; error: string };

export async function verifyOtpWithAttempts(input: {
  email: string;
  purpose: string;
  otp: string;
  /** Thông báo khi OTP đúng nhưng đã hết hạn (khác nhau giữa đổi MK và đăng ký) */
  expiredMessage: string;
}): Promise<OtpVerifyResult> {
  const email = input.email.trim().toLowerCase();

  // Đọc KHÔNG cache: bộ đếm lần sai phải mới, nếu không cache 45s cho phép dò thoải mái.
  const all = await readSheetAsObjects(SHEETS.RESET, { noCache: true });
  const byToken = new Map<string, Record<string, string>>();
  const rows: OtpRow[] = [];
  for (const r of all) {
    if (cell(r, ["Email"]).toLowerCase() !== email) continue;
    if (cell(r, ["Purpose"]) !== input.purpose) continue;
    if (isUsed(r.Used)) continue;
    const createdAt = cell(r, ["CreatedAt"]);
    const realToken = cell(r, ["Token"]);
    const token = realToken || `${email}|${input.purpose}|${createdAt}`;
    byToken.set(token, r);
    rows.push({
      token,
      otp: cell(r, ["OTP", "Otp"]),
      attempts: Math.max(parseAttempts(r.Attempts), memory.get(token)),
      createdAtMs: Date.parse(createdAt) || 0,
      expiredAtMs: Date.parse(cell(r, ["ExpiredAt"])) || null,
    });
  }

  const d = decideOtp(rows, input.otp, Date.now(), MAX_OTP_ATTEMPTS);

  switch (d.kind) {
    case "none":
      return { ok: false, error: MSG_OTP_INVALID };
    case "expired":
      return { ok: false, error: input.expiredMessage };
    case "locked":
      return { ok: false, error: MSG_OTP_LOCKED };
    case "match": {
      const record = byToken.get(d.row.token);
      if (!record) return { ok: false, error: MSG_OTP_INVALID };
      return { ok: true, record };
    }
    case "mismatch": {
      const after = memory.set(d.newest.token, d.attemptsAfter);
      const realToken = cell(byToken.get(d.newest.token) || {}, ["Token"]);
      if (realToken && (await hasAttemptsColumn())) {
        try {
          await updateSheetRowByKey(SHEETS.RESET, "Token", realToken, {
            Attempts: after,
          });
        } catch (e) {
          // Bộ đếm trong bộ nhớ vẫn có tác dụng; chỉ cảnh báo.
          console.warn("[otp] không ghi được Attempts:", (e as Error)?.message);
        }
      }
      if (after >= MAX_OTP_ATTEMPTS) {
        console.warn(
          `[otp] OTP_LOCKED purpose=${input.purpose} email=${email.charAt(0)}***${email.slice(email.indexOf("@"))}`
        );
        return { ok: false, error: MSG_OTP_LOCKED };
      }
      return { ok: false, error: MSG_OTP_INVALID };
    }
  }
  // Không bao giờ tới đây (decideOtp luôn trả một trong 5 kiểu trên); nếu tới thì từ chối.
  return { ok: false, error: MSG_OTP_INVALID };
}
