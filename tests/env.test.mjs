import test from "node:test";
import assert from "node:assert/strict";
import {
  getAuthSalt,
  authSaltSource,
  isDebugRoutesEnabled,
  evaluateAuthConfig,
} from "../src/lib/env.ts";

const PROD = { NODE_ENV: "production" };
const codes = (env) => evaluateAuthConfig(env).map((i) => i.code);

test("getAuthSalt giữ nguyên thứ tự ưu tiên cũ", () => {
  assert.equal(getAuthSalt({}), "");
  assert.equal(getAuthSalt({ GOOGLE_SHEETS_SPREADSHEET_ID: "sheet" }), "sheet");
  assert.equal(getAuthSalt({ SALT: "s", GOOGLE_SHEETS_SPREADSHEET_ID: "sheet" }), "s");
  assert.equal(getAuthSalt({ GOOGLE_AUTH_SALT: "g", SALT: "s" }), "g");
  assert.equal(
    getAuthSalt({ SECRET_SALT: "x", GOOGLE_AUTH_SALT: "g", SALT: "s", GOOGLE_SHEETS_SPREADSHEET_ID: "sheet" }),
    "x"
  );
});

test("getAuthSalt KHÔNG trim (hash phải khớp từng byte với hash đã lưu)", () => {
  assert.equal(getAuthSalt({ SECRET_SALT: " abc " }), " abc ");
});

test("authSaltSource", () => {
  assert.equal(authSaltSource({}), "NONE");
  assert.equal(authSaltSource({ GOOGLE_SHEETS_SPREADSHEET_ID: "id" }), "SPREADSHEET_ID");
  assert.equal(authSaltSource({ SECRET_SALT: "a", GOOGLE_SHEETS_SPREADSHEET_ID: "id" }), "SECRET_SALT");
  assert.equal(authSaltSource({ SALT: "a" }), "SALT");
});

test("debug routes: dev bật, production tắt trừ khi ENABLE_DEBUG_ROUTES", () => {
  assert.equal(isDebugRoutesEnabled({}), true);
  assert.equal(isDebugRoutesEnabled({ NODE_ENV: "development" }), true);
  assert.equal(isDebugRoutesEnabled(PROD), false);
  assert.equal(isDebugRoutesEnabled({ ...PROD, ENABLE_DEBUG_ROUTES: "0" }), false);
  assert.equal(isDebugRoutesEnabled({ ...PROD, ENABLE_DEBUG_ROUTES: "false" }), false);
  assert.equal(isDebugRoutesEnabled({ ...PROD, ENABLE_DEBUG_ROUTES: "1" }), true);
  assert.equal(isDebugRoutesEnabled({ ...PROD, ENABLE_DEBUG_ROUTES: "TRUE" }), true);
});

test("evaluateAuthConfig: không báo gì ngoài production", () => {
  assert.deepEqual(evaluateAuthConfig({}), []);
  assert.deepEqual(evaluateAuthConfig({ NODE_ENV: "development" }), []);
});

test("evaluateAuthConfig: thiếu / ngắn AUTH_SECRET", () => {
  assert.ok(codes(PROD).includes("AUTH_SECRET_MISSING"));
  assert.ok(codes({ ...PROD, AUTH_SECRET: "short" }).includes("AUTH_SECRET_TOO_SHORT"));
  assert.ok(codes({ ...PROD, AUTH_SECRET: "a".repeat(20) }).includes("AUTH_SECRET_SHORT"));
  const ok = codes({ ...PROD, AUTH_SECRET: "a".repeat(32), SECRET_SALT: "x" });
  assert.deepEqual(ok, []);
});

test("evaluateAuthConfig: TOKEN_SECRET / JWT_SECRET cũng được chấp nhận", () => {
  assert.ok(!codes({ ...PROD, TOKEN_SECRET: "a".repeat(40), SECRET_SALT: "x" }).includes("AUTH_SECRET_MISSING"));
  assert.ok(!codes({ ...PROD, JWT_SECRET: "a".repeat(40), SECRET_SALT: "x" }).includes("AUTH_SECRET_MISSING"));
});

test("evaluateAuthConfig: salt lấy từ ID spreadsheet chỉ là cảnh báo, không phải lỗi", () => {
  const issues = evaluateAuthConfig({
    ...PROD,
    AUTH_SECRET: "a".repeat(32),
    GOOGLE_SHEETS_SPREADSHEET_ID: "id",
  });
  const salt = issues.find((i) => i.code === "AUTH_SALT_FALLBACK");
  assert.ok(salt);
  assert.equal(salt.severity, "warn");
});

test("evaluateAuthConfig: cờ debug / dev bật trên production", () => {
  const c = codes({
    ...PROD,
    AUTH_SECRET: "a".repeat(32),
    SECRET_SALT: "x",
    ENABLE_DEBUG_ROUTES: "1",
    ALLOW_MOCK_LOGIN: "true",
  });
  assert.ok(c.includes("DEBUG_ROUTES_ENABLED"));
  assert.ok(c.includes("DEV_FLAGS_SET"));
});

test("evaluateAuthConfig: không bao giờ chứa giá trị bí mật trong thông báo", () => {
  const secret = "SUPERSECRETVALUE1234567890ABCDEFGH";
  const salt = "MYSALTVALUE";
  const text = JSON.stringify(
    evaluateAuthConfig({ ...PROD, AUTH_SECRET: secret.slice(0, 10), SECRET_SALT: salt, GOOGLE_SHEETS_SPREADSHEET_ID: "ID123456" })
  );
  assert.ok(!text.includes(secret.slice(0, 10)));
  assert.ok(!text.includes(salt));
  assert.ok(!text.includes("ID123456"));
});
