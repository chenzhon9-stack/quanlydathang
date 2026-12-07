import test from "node:test";
import assert from "node:assert/strict";
import {
  getBootstrapAdminEmail,
  decideRegistration,
  maskEmail,
} from "../src/lib/bootstrap-admin.ts";

const ENV = { BOOTSTRAP_ADMIN_EMAIL: "Admin@Example.com" };

test("getBootstrapAdminEmail: trim + lowercase, trống → chuỗi rỗng", () => {
  assert.equal(getBootstrapAdminEmail({}), "");
  assert.equal(getBootstrapAdminEmail({ BOOTSTRAP_ADMIN_EMAIL: "   " }), "");
  assert.equal(getBootstrapAdminEmail(ENV), "admin@example.com");
  assert.equal(getBootstrapAdminEmail({ BOOTSTRAP_ADMIN_EMAIL: "  A@B.com " }), "a@b.com");
});

test("sheet đã có user → regular, bất kể biến BOOTSTRAP", () => {
  assert.deepEqual(decideRegistration({ email: "x@y.com", existingUserCount: 1 }, {}), { kind: "regular" });
  assert.deepEqual(decideRegistration({ email: "x@y.com", existingUserCount: 5 }, ENV), { kind: "regular" });
  // kể cả đúng email bootstrap, khi đã có user thì KHÔNG thành admin
  assert.deepEqual(decideRegistration({ email: "admin@example.com", existingUserCount: 1 }, ENV), { kind: "regular" });
});

test("sheet trống + biến BOOTSTRAP trống → CHẶN", () => {
  assert.deepEqual(decideRegistration({ email: "a@b.com", existingUserCount: 0 }, {}), {
    kind: "blocked",
    code: "BOOTSTRAP_NOT_CONFIGURED",
  });
  assert.deepEqual(
    decideRegistration({ email: "a@b.com", existingUserCount: 0 }, { BOOTSTRAP_ADMIN_EMAIL: " " }),
    { kind: "blocked", code: "BOOTSTRAP_NOT_CONFIGURED" }
  );
});

test("sheet trống + email khác biến BOOTSTRAP → CHẶN", () => {
  assert.deepEqual(decideRegistration({ email: "other@example.com", existingUserCount: 0 }, ENV), {
    kind: "blocked",
    code: "BOOTSTRAP_EMAIL_MISMATCH",
  });
});

test("sheet trống + đúng email BOOTSTRAP (không phân biệt hoa/thường, khoảng trắng) → bootstrap_admin", () => {
  assert.deepEqual(decideRegistration({ email: "admin@example.com", existingUserCount: 0 }, ENV), {
    kind: "bootstrap_admin",
  });
  assert.deepEqual(decideRegistration({ email: "  ADMIN@EXAMPLE.COM ", existingUserCount: 0 }, ENV), {
    kind: "bootstrap_admin",
  });
});

test("email rỗng/undefined khi sheet trống không bao giờ thành admin", () => {
  assert.equal(decideRegistration({ email: "", existingUserCount: 0 }, ENV).kind, "blocked");
  assert.equal(decideRegistration({ email: undefined, existingUserCount: 0 }, ENV).kind, "blocked");
});

test("maskEmail", () => {
  assert.equal(maskEmail("abc@x.com"), "a***@x.com");
  assert.equal(maskEmail("Z@Y.vn"), "z***@y.vn");
  assert.equal(maskEmail("khong-co-a-cong"), "***");
  assert.equal(maskEmail(""), "***");
});
