import test from "node:test";
import assert from "node:assert/strict";
import {
  bearerFromHeader,
  decideOnVerifyError,
  isReadMethod,
  modeForMethod,
  readGraceMs,
  sessionFailure,
  DEFAULT_READ_GRACE_MS,
  MAX_READ_GRACE_MS,
} from "../src/lib/session-policy.ts";

test("modeForMethod: GET/HEAD/OPTIONS = read, còn lại = write", () => {
  for (const m of ["GET", "get", "HEAD", "OPTIONS", undefined, null, ""]) {
    assert.equal(modeForMethod(m), "read", String(m));
    assert.equal(isReadMethod(m), true);
  }
  for (const m of ["POST", "PATCH", "PUT", "DELETE", "post"]) {
    assert.equal(modeForMethod(m), "write", m);
  }
});

test("decideOnVerifyError — write luôn từ chối khi Sheets lỗi", () => {
  assert.equal(decideOnVerifyError("write", null), "deny");
  assert.equal(decideOnVerifyError("write", 0), "deny");
  assert.equal(decideOnVerifyError("write", 5_000), "deny");
});

test("decideOnVerifyError — read dùng cache còn trong grace, quá grace thì từ chối", () => {
  assert.equal(decideOnVerifyError("read", null), "deny");
  assert.equal(decideOnVerifyError("read", 0), "use_stale");
  assert.equal(decideOnVerifyError("read", DEFAULT_READ_GRACE_MS), "use_stale");
  assert.equal(decideOnVerifyError("read", DEFAULT_READ_GRACE_MS + 1), "deny");
  assert.equal(decideOnVerifyError("read", 200_000, 300_000), "use_stale");
  assert.equal(decideOnVerifyError("read", 10_000, 0), "deny");
});

test("decideOnVerifyError — legacy giữ hành vi cũ (cache ≤ 60s, nếu không thì cho qua)", () => {
  assert.equal(decideOnVerifyError("legacy", 1_000), "use_stale");
  assert.equal(decideOnVerifyError("legacy", 60_000), "use_stale");
  assert.equal(decideOnVerifyError("legacy", 60_001), "allow_token");
  assert.equal(decideOnVerifyError("legacy", null), "allow_token");
});

test("readGraceMs: mặc định, hợp lệ, kẹp trần, giá trị sai", () => {
  assert.equal(readGraceMs(undefined), DEFAULT_READ_GRACE_MS);
  assert.equal(readGraceMs(""), DEFAULT_READ_GRACE_MS);
  assert.equal(readGraceMs("abc"), DEFAULT_READ_GRACE_MS);
  assert.equal(readGraceMs("-5"), DEFAULT_READ_GRACE_MS);
  assert.equal(readGraceMs("0"), 0);
  assert.equal(readGraceMs("120000"), 120000);
  assert.equal(readGraceMs("99999999"), MAX_READ_GRACE_MS);
});

test("bearerFromHeader: neo đầu chuỗi, không phân biệt hoa thường", () => {
  assert.equal(bearerFromHeader("Bearer abc.def"), "abc.def");
  assert.equal(bearerFromHeader("bearer   abc"), "abc");
  assert.equal(bearerFromHeader("BEARER abc"), "abc");
  assert.equal(bearerFromHeader("  Bearer abc  "), "abc");
  assert.equal(bearerFromHeader(null), null);
  assert.equal(bearerFromHeader(undefined), null);
  assert.equal(bearerFromHeader(""), null);
  assert.equal(bearerFromHeader("Bearer"), null);
  assert.equal(bearerFromHeader("Bearer "), null);
  assert.equal(bearerFromHeader("Basic abc"), null);
  // Trước đây replace("Bearer ", "") không neo đầu → "x Bearer y" vẫn được xử lý thành "x y"
  assert.equal(bearerFromHeader("x Bearer y"), null);
});

test("sessionFailure: 401 cho đăng nhập, 503 cho Sheets không khả dụng", () => {
  assert.equal(sessionFailure("AUTH_REQUIRED").status, 401);
  assert.equal(sessionFailure("SESSION_REVOKED").status, 401);
  const u = sessionFailure("AUTH_UNAVAILABLE");
  assert.equal(u.status, 503);
  assert.equal(u.code, "AUTH_UNAVAILABLE");
  // client chỉ đăng xuất với 401 + (SESSION_REVOKED|AUTH_REQUIRED|AUTH_INVALID|TOKEN_EXPIRED)
  assert.ok(!["SESSION_REVOKED", "AUTH_REQUIRED", "AUTH_INVALID", "TOKEN_EXPIRED"].includes(u.code));
  assert.match(u.message, /Chưa có thay đổi nào được lưu/);
});
