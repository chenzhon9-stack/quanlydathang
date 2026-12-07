/**
 * Quyết định xác minh OTP có ĐẾM LẦN SAI — hàm thuần để test bằng `node --test`.
 *
 * Bối cảnh: trước đây Vercel không giới hạn số lần nhập OTP (GAS thì khóa sau 5 lần sai/15 phút
 * theo email|purpose bằng CacheService). Ở đây dùng cột `Attempts` trong tab PasswordReset;
 * GAS đọc tab theo TÊN header nên cột thêm vào không ảnh hưởng GAS. OTP vẫn lưu plaintext
 * vì GAS `verifyOtp_` so sánh trực tiếp cột OTP.
 *
 * Ngữ nghĩa:
 *  - chỉ xét các dòng CHƯA dùng của (email, purpose);
 *  - số lần sai được ghi trên dòng "đang hiệu lực" MỚI NHẤT; ≥ MAX thì khóa (kể cả nhập đúng),
 *    người dùng phải xin mã mới (dòng mới có Attempts = 0) — giống GAS;
 *  - OTP cũ chưa hết hạn vẫn được chấp nhận như hành vi hiện tại của Vercel (trừ khi đang khóa).
 */
import { timingSafeEqual } from "crypto";

export const MAX_OTP_ATTEMPTS = 5;

export type OtpRow = {
  /** Khóa dòng (cột Token). Dòng không có token dùng khóa tự tạo. */
  token: string;
  otp: string;
  /** Số lần sai đã biết (đã gộp sheet + bộ nhớ). */
  attempts: number;
  createdAtMs: number;
  /** null = không có hạn */
  expiredAtMs: number | null;
};

export type OtpDecision =
  | { kind: "none" } //                                  không có OTP nào để so (không ghi gì)
  | { kind: "expired" } //                               OTP khớp nhưng đã hết hạn
  | { kind: "locked" } //                                đã sai ≥ MAX lần
  | { kind: "match"; row: OtpRow } //                    đúng
  | { kind: "mismatch"; newest: OtpRow; attemptsAfter: number }; // sai → ghi attemptsAfter vào `newest`

export function parseAttempts(v: unknown): number {
  const n = Number(String(v ?? "").trim());
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** So sánh chuỗi theo thời gian không đổi (độ dài khác → false). */
export function otpEquals(a: string, b: string): boolean {
  const ba = Buffer.from(String(a ?? ""), "utf8");
  const bb = Buffer.from(String(b ?? ""), "utf8");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function decideOtp(
  rows: OtpRow[],
  input: string,
  nowMs: number,
  max: number = MAX_OTP_ATTEMPTS
): OtpDecision {
  const byNewest = (a: OtpRow, b: OtpRow) => b.createdAtMs - a.createdAtMs;
  const isActive = (r: OtpRow) => r.expiredAtMs === null || r.expiredAtMs >= nowMs;

  const active = rows.filter(isActive).sort(byNewest);
  // So hết các dòng (không thoát sớm) để thời gian xử lý không lộ dòng nào khớp.
  const matchedAll = rows.map((r) => otpEquals(r.otp, input));

  if (!active.length) {
    const expiredMatch = rows.some((r, i) => !isActive(r) && matchedAll[i]);
    return expiredMatch ? { kind: "expired" } : { kind: "none" };
  }

  const newest = active[0];
  if (newest.attempts >= max) return { kind: "locked" };

  const hit = rows
    .map((r, i) => ({ r, ok: matchedAll[i] && isActive(r) }))
    .filter((x) => x.ok)
    .map((x) => x.r)
    .sort(byNewest)[0];
  if (hit) return { kind: "match", row: hit };

  return { kind: "mismatch", newest, attemptsAfter: newest.attempts + 1 };
}

/**
 * Bộ nhớ đếm lần sai theo token, trong phạm vi MỘT instance serverless.
 * Bổ trợ cho cột Attempts: (1) khi sheet chưa có cột Attempts, (2) khi ghi sheet lỗi,
 * (3) hai request tới cùng instance không "mất cập nhật" như đọc-sửa-ghi trên sheet.
 * Không thay thế cột Attempts (instance khác không thấy bộ đếm này).
 */
export class OtpAttemptMemory {
  private m = new Map<string, { n: number; exp: number }>();
  private ttlMs: number;
  private maxKeys: number;
  private now: () => number;

  // (không dùng "parameter properties": Node strip-types của test không hỗ trợ)
  constructor(
    ttlMs: number = 20 * 60 * 1000,
    maxKeys: number = 5000,
    now: () => number = Date.now
  ) {
    this.ttlMs = ttlMs;
    this.maxKeys = maxKeys;
    this.now = now;
  }

  get(key: string): number {
    const e = this.m.get(key);
    if (!e) return 0;
    if (e.exp < this.now()) {
      this.m.delete(key);
      return 0;
    }
    return e.n;
  }

  /** Đặt số lần sai (không bao giờ hạ thấp giá trị đang có). */
  set(key: string, n: number): number {
    this.prune();
    const v = Math.max(this.get(key), n);
    this.m.set(key, { n: v, exp: this.now() + this.ttlMs });
    return v;
  }

  private prune() {
    if (this.m.size < this.maxKeys) return;
    const t = this.now();
    for (const [k, v] of this.m) if (v.exp < t) this.m.delete(k);
    // vẫn đầy → bỏ bớt các khóa cũ nhất để không phình bộ nhớ
    while (this.m.size >= this.maxKeys) {
      const first = this.m.keys().next().value;
      if (first === undefined) break;
      this.m.delete(first);
    }
  }
}
