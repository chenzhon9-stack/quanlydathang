import test from "node:test";
import assert from "node:assert/strict";
import {
  cacheTtlFor,
  createSingleFlight,
  isRetryableSheetsError,
  retryDelayMs,
  withRetry,
  MASTER_SHEET_NAMES,
  DEFAULT_TTL_MS,
  DEFAULT_MASTER_TTL_MS,
} from "../src/lib/sheets/read-policy.ts";

test("cacheTtlFor: mặc định — giao dịch 45s, danh mục 5 phút", () => {
  assert.equal(cacheTtlFor("DonHang_Chitiet", {}), DEFAULT_TTL_MS);
  assert.equal(cacheTtlFor("DM_Xe", {}), DEFAULT_MASTER_TTL_MS);
  assert.equal(cacheTtlFor("DM_HangHoa", {}), 300_000);
});

test("cacheTtlFor: User / UserRoles / RolePermissions / DM_GiaMua KHÔNG nằm trong nhóm danh mục", () => {
  for (const n of ["User", "UserRoles", "RolePermissions", "DM_GiaMua", "PasswordReset", "System_Config"]) {
    assert.equal(MASTER_SHEET_NAMES.has(n), false, n);
    assert.equal(cacheTtlFor(n, {}), DEFAULT_TTL_MS, n);
  }
});

test("cacheTtlFor: SHEET_CACHE_TTL_MS=0 tắt cache mọi sheet kể cả danh mục", () => {
  assert.equal(cacheTtlFor("DM_Xe", { SHEET_CACHE_TTL_MS: "0" }), 0);
  assert.equal(cacheTtlFor("DonHang", { SHEET_CACHE_TTL_MS: "0" }), 0);
});

test("cacheTtlFor: chuỗi rỗng / sai → dùng mặc định (không tắt cache nhầm)", () => {
  assert.equal(cacheTtlFor("DonHang", { SHEET_CACHE_TTL_MS: "" }), DEFAULT_TTL_MS);
  assert.equal(cacheTtlFor("DonHang", { SHEET_CACHE_TTL_MS: "abc" }), DEFAULT_TTL_MS);
  assert.equal(cacheTtlFor("DM_Xe", { SHEET_CACHE_MASTER_TTL_MS: "" }), DEFAULT_MASTER_TTL_MS);
  assert.equal(cacheTtlFor("DM_Xe", { SHEET_CACHE_MASTER_TTL_MS: "-5" }), DEFAULT_MASTER_TTL_MS);
});

test("cacheTtlFor: danh mục không bao giờ ngắn hơn TTL chung", () => {
  assert.equal(
    cacheTtlFor("DM_Xe", { SHEET_CACHE_TTL_MS: "600000", SHEET_CACHE_MASTER_TTL_MS: "1000" }),
    600_000
  );
  assert.equal(cacheTtlFor("DM_Xe", { SHEET_CACHE_MASTER_TTL_MS: "10000" }), DEFAULT_TTL_MS);
});

test("isRetryableSheetsError: 429/5xx và lỗi mạng thì thử lại; 400/401/403/404 thì không", () => {
  for (const code of [429, 500, 502, 503, 504]) {
    assert.equal(isRetryableSheetsError({ code }), true, String(code));
  }
  assert.equal(isRetryableSheetsError({ response: { status: 503 } }), true);
  assert.equal(isRetryableSheetsError({ status: 429 }), true);
  assert.equal(isRetryableSheetsError({ code: "429" }), true);
  assert.equal(isRetryableSheetsError({ code: "ECONNRESET" }), true);
  assert.equal(isRetryableSheetsError({ code: "ETIMEDOUT" }), true);
  for (const code of [400, 401, 403, 404]) {
    assert.equal(isRetryableSheetsError({ code }), false, String(code));
  }
  assert.equal(isRetryableSheetsError(new Error("boom")), false);
  assert.equal(isRetryableSheetsError(null), false);
  assert.equal(isRetryableSheetsError("x"), false);
});

test("retryDelayMs: tăng theo cấp số 3, nhiễu ≤ 25%", () => {
  assert.equal(retryDelayMs(0, 300, () => 0), 300);
  assert.equal(retryDelayMs(1, 300, () => 0), 900);
  assert.equal(retryDelayMs(0, 300, () => 1), 375);
});

test("withRetry: thành công ngay → không ngủ, không thử lại", async () => {
  let calls = 0;
  const sleeps = [];
  const v = await withRetry(async () => (calls++, "ok"), { sleep: async (ms) => void sleeps.push(ms) });
  assert.equal(v, "ok");
  assert.equal(calls, 1);
  assert.deepEqual(sleeps, []);
});

test("withRetry: lỗi tạm thời 2 lần rồi thành công", async () => {
  let calls = 0;
  const sleeps = [];
  const retries = [];
  const v = await withRetry(
    async () => {
      calls++;
      if (calls < 3) throw { code: 429 };
      return "ok";
    },
    {
      sleep: async (ms) => void sleeps.push(ms),
      rand: () => 0,
      onRetry: (i) => retries.push(i.attempt),
    }
  );
  assert.equal(v, "ok");
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [300, 900]);
  assert.deepEqual(retries, [1, 2]);
});

test("withRetry: hết số lần thử thì ném lỗi gốc", async () => {
  let calls = 0;
  const err = { code: 503 };
  await assert.rejects(
    withRetry(async () => (calls++, Promise.reject(err)), { sleep: async () => {}, retries: 2 }),
    (e) => e === err
  );
  assert.equal(calls, 3);
});

test("withRetry: lỗi không phải tạm thời → ném ngay, không thử lại", async () => {
  let calls = 0;
  await assert.rejects(
    withRetry(async () => (calls++, Promise.reject({ code: 403 })), { sleep: async () => {} })
  );
  assert.equal(calls, 1);
});

test("singleFlight: các lời gọi đồng thời cùng khóa chỉ chạy 1 lần", async () => {
  const sf = createSingleFlight();
  let runs = 0;
  let release;
  const gate = new Promise((r) => (release = r));
  const fn = async () => {
    runs++;
    await gate;
    return { n: runs };
  };
  const ps = [sf.run("a", fn), sf.run("a", fn), sf.run("a", fn)];
  assert.equal(sf.size(), 1);
  release();
  const out = await Promise.all(ps);
  assert.equal(runs, 1);
  assert.equal(out[0], out[1]);
  assert.equal(out[1], out[2]);
  assert.equal(sf.size(), 0);
});

test("singleFlight: khóa khác nhau chạy riêng", async () => {
  const sf = createSingleFlight();
  let runs = 0;
  await Promise.all([sf.run("a", async () => runs++), sf.run("b", async () => runs++)]);
  assert.equal(runs, 2);
});

test("singleFlight: xong rồi gọi lại thì chạy lại (không nhớ kết quả)", async () => {
  const sf = createSingleFlight();
  let runs = 0;
  await sf.run("a", async () => runs++);
  await sf.run("a", async () => runs++);
  assert.equal(runs, 2);
});

test("singleFlight: lỗi không bị nhớ — lần sau thử lại; người chờ chung đều nhận lỗi", async () => {
  const sf = createSingleFlight();
  let runs = 0;
  let fail;
  const gate = new Promise((_, rej) => (fail = rej));
  const bad = async () => {
    runs++;
    await gate;
  };
  const p1 = sf.run("a", bad);
  const p2 = sf.run("a", bad);
  fail(new Error("sheets down"));
  await assert.rejects(p1, /sheets down/);
  await assert.rejects(p2, /sheets down/);
  assert.equal(runs, 1);
  assert.equal(sf.size(), 0);
  const v = await sf.run("a", async () => "ok");
  assert.equal(v, "ok");
});

test("singleFlight: lỗi ném đồng bộ trong fn không để lại khóa mồ côi", async () => {
  const sf = createSingleFlight();
  await assert.rejects(
    sf.run("a", () => {
      throw new Error("sync boom");
    }),
    /sync boom/
  );
  assert.equal(sf.size(), 0);
  assert.equal(await sf.run("a", async () => 1), 1);
});
