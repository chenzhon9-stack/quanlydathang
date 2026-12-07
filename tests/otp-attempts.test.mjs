import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_OTP_ATTEMPTS,
  parseAttempts,
  otpEquals,
  decideOtp,
  OtpAttemptMemory,
} from "../src/lib/otp-attempts.ts";

const NOW = Date.parse("2026-12-07T10:00:00Z");
const MIN = 60_000;
const row = (o = {}) => ({
  token: "T1",
  otp: "123456",
  attempts: 0,
  createdAtMs: NOW - 2 * MIN,
  expiredAtMs: NOW + 13 * MIN,
  ...o,
});

test("MAX_OTP_ATTEMPTS = 5 (khớp GAS verifyOtp_)", () => {
  assert.equal(MAX_OTP_ATTEMPTS, 5);
});

test("parseAttempts: rỗng/sai kiểu/âm → 0; số/chuỗi số → số nguyên", () => {
  for (const v of [undefined, null, "", "  ", "abc", -3, NaN, "-1"]) {
    assert.equal(parseAttempts(v), 0, String(v));
  }
  assert.equal(parseAttempts(3), 3);
  assert.equal(parseAttempts("4"), 4);
  assert.equal(parseAttempts(" 2 "), 2);
  assert.equal(parseAttempts("2.9"), 2);
});

test("otpEquals: đúng/sai, khác độ dài không ném lỗi", () => {
  assert.equal(otpEquals("123456", "123456"), true);
  assert.equal(otpEquals("123456", "123457"), false);
  assert.equal(otpEquals("123456", "12345"), false);
  assert.equal(otpEquals("", ""), true);
  assert.equal(otpEquals(undefined, "x"), false);
});

test("không có dòng OTP nào → none (không ghi gì)", () => {
  assert.deepEqual(decideOtp([], "123456", NOW), { kind: "none" });
});

test("OTP đúng, chưa hết hạn → match", () => {
  const d = decideOtp([row()], "123456", NOW);
  assert.equal(d.kind, "match");
  assert.equal(d.row.token, "T1");
});

test("OTP sai → mismatch, attemptsAfter = attempts + 1, ghi trên dòng MỚI NHẤT", () => {
  const old = row({ token: "OLD", otp: "111111", createdAtMs: NOW - 10 * MIN });
  const cur = row({ token: "NEW", otp: "222222", attempts: 2 });
  const d = decideOtp([old, cur], "999999", NOW);
  assert.equal(d.kind, "mismatch");
  assert.equal(d.newest.token, "NEW");
  assert.equal(d.attemptsAfter, 3);
});

test("khóa khi dòng mới nhất đã sai ≥ 5 lần — kể cả nhập ĐÚNG", () => {
  assert.equal(decideOtp([row({ attempts: 5 })], "999999", NOW).kind, "locked");
  assert.equal(decideOtp([row({ attempts: 5 })], "123456", NOW).kind, "locked");
  assert.equal(decideOtp([row({ attempts: 9 })], "123456", NOW).kind, "locked");
  assert.equal(decideOtp([row({ attempts: 4 })], "123456", NOW).kind, "match");
});

test("lần sai thứ 5 → attemptsAfter = 5 (service sẽ báo khóa)", () => {
  const d = decideOtp([row({ attempts: 4 })], "000000", NOW);
  assert.equal(d.kind, "mismatch");
  assert.equal(d.attemptsAfter, 5);
});

test("xin mã mới (dòng mới, attempts 0) mở khóa; OTP cũ còn hạn vẫn được nhận như trước", () => {
  const locked = row({ token: "OLD", otp: "111111", attempts: 5, createdAtMs: NOW - 10 * MIN });
  const fresh = row({ token: "NEW", otp: "222222", attempts: 0, createdAtMs: NOW - 1 * MIN });
  assert.equal(decideOtp([locked, fresh], "222222", NOW).kind, "match");
  const d = decideOtp([locked, fresh], "111111", NOW);
  assert.equal(d.kind, "match"); // hành vi hiện tại của Vercel: OTP cũ chưa hết hạn vẫn dùng được
  assert.equal(d.row.token, "OLD");
});

test("OTP đúng nhưng hết hạn → expired (không phải none)", () => {
  const d = decideOtp([row({ expiredAtMs: NOW - 1 })], "123456", NOW);
  assert.deepEqual(d, { kind: "expired" });
});

test("OTP sai và dòng đã hết hạn → none (không lộ gì, không ghi)", () => {
  assert.deepEqual(decideOtp([row({ expiredAtMs: NOW - 1 })], "000000", NOW), { kind: "none" });
});

test("không có hạn (expiredAtMs null) → vẫn hiệu lực như hành vi cũ", () => {
  assert.equal(decideOtp([row({ expiredAtMs: null })], "123456", NOW).kind, "match");
});

test("dòng hết hạn không bị tính vào khóa của dòng đang hiệu lực", () => {
  const expiredLocked = row({ token: "OLD", attempts: 5, expiredAtMs: NOW - MIN, createdAtMs: NOW - 30 * MIN });
  const active = row({ token: "NEW", otp: "654321", attempts: 0 });
  assert.equal(decideOtp([expiredLocked, active], "654321", NOW).kind, "match");
});

test("OtpAttemptMemory: set không bao giờ hạ thấp; hết hạn thì về 0", () => {
  let t = 1000;
  const m = new OtpAttemptMemory(5000, 100, () => t);
  assert.equal(m.get("a"), 0);
  assert.equal(m.set("a", 2), 2);
  assert.equal(m.set("a", 1), 2);
  assert.equal(m.set("a", 3), 3);
  t += 4999;
  assert.equal(m.get("a"), 3);
  t += 2;
  assert.equal(m.get("a"), 0);
});

test("OtpAttemptMemory: giới hạn số khóa, không phình bộ nhớ", () => {
  const m = new OtpAttemptMemory(60_000, 3, () => 1);
  for (const k of ["a", "b", "c", "d", "e"]) m.set(k, 1);
  const alive = ["a", "b", "c", "d", "e"].filter((k) => m.get(k) > 0);
  assert.ok(alive.length <= 3, `còn ${alive.length}`);
  assert.equal(m.get("e"), 1);
});
