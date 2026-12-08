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
  HEAVY_SHEET_NAMES,
  createReadLimiter,
  heavyConcurrency,
  isHeavySheet,
  pickStale,
  staleMaxMs,
  DEFAULT_STALE_MAX_MS,
} from "../src/lib/sheets/read-policy.ts";
import { SheetsReadError } from "../src/lib/sheets/read-error.ts";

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

test("isRetryableSheetsError: 5xx và lỗi mạng thì thử lại; 429 (hạn mức) và 4xx thì KHÔNG", () => {
  for (const code of [500, 502, 503, 504]) {
    assert.equal(isRetryableSheetsError({ code }), true, String(code));
  }
  assert.equal(isRetryableSheetsError({ response: { status: 503 } }), true);
  assert.equal(isRetryableSheetsError({ status: 504 }), true);
  assert.equal(isRetryableSheetsError({ code: "503" }), true);
  assert.equal(isRetryableSheetsError({ code: "ECONNRESET" }), true);
  assert.equal(isRetryableSheetsError({ code: "ETIMEDOUT" }), true);
  // 429 = "Read requests per minute per user": retry ngay chỉ tốn thêm hạn mức
  assert.equal(isRetryableSheetsError({ code: 429 }), false);
  assert.equal(isRetryableSheetsError({ response: { status: 429 } }), false);
  assert.equal(isRetryableSheetsError({ code: "429" }), false);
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
      if (calls < 3) throw { code: 503 };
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

test("isHeavySheet: 3 sheet giao dịch lớn là nặng; danh mục/xác thực thì không", () => {
  for (const n of ["DonHang", "DonHang_Chitiet", "Chitiet_Giaohang"]) {
    assert.equal(isHeavySheet(n), true, n);
  }
  for (const n of ["User", "UserRoles", "RolePermissions", "DM_Xe", "DM_HangHoa", "KHSANLUONG", "DM_GiaMua", "PasswordReset"]) {
    assert.equal(isHeavySheet(n), false, n);
  }
  assert.ok(HEAVY_SHEET_NAMES.size >= 3);
});

test("heavyConcurrency: mặc định 1; 0 = không giới hạn; sai → mặc định", () => {
  assert.equal(heavyConcurrency({}), 1);
  assert.equal(heavyConcurrency({ SHEETS_HEAVY_READ_CONCURRENCY: "" }), 1);
  assert.equal(heavyConcurrency({ SHEETS_HEAVY_READ_CONCURRENCY: "2" }), 2);
  assert.equal(heavyConcurrency({ SHEETS_HEAVY_READ_CONCURRENCY: "0" }), Infinity);
  assert.equal(heavyConcurrency({ SHEETS_HEAVY_READ_CONCURRENCY: "abc" }), 1);
  assert.equal(heavyConcurrency({ SHEETS_HEAVY_READ_CONCURRENCY: "-1" }), 1);
  assert.equal(heavyConcurrency({ SHEETS_HEAVY_READ_CONCURRENCY: "1.5" }), 1);
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}
const tick = () => new Promise((r) => setImmediate(r));

test("readLimiter: max=1 chạy lần lượt, đúng thứ tự FIFO", async () => {
  const lim = createReadLimiter(1);
  const order = [];
  const gates = [deferred(), deferred(), deferred()];
  const ps = gates.map((g, i) =>
    lim.run(async () => {
      order.push(`start${i}`);
      await g.promise;
      order.push(`end${i}`);
      return i;
    })
  );
  await tick();
  assert.deepEqual(lim.stats(), { active: 1, queued: 2 });
  assert.deepEqual(order, ["start0"]);
  gates[0].resolve();
  await tick();
  assert.deepEqual(order, ["start0", "end0", "start1"]);
  gates[1].resolve();
  await tick();
  gates[2].resolve();
  assert.deepEqual(await Promise.all(ps), [0, 1, 2]);
  assert.deepEqual(order, ["start0", "end0", "start1", "end1", "start2", "end2"]);
  assert.deepEqual(lim.stats(), { active: 0, queued: 0 });
});

test("readLimiter: không bao giờ vượt max (max=2)", async () => {
  const lim = createReadLimiter(2);
  let active = 0;
  let peak = 0;
  const gates = Array.from({ length: 6 }, () => deferred());
  const ps = gates.map((g) =>
    lim.run(async () => {
      active++;
      peak = Math.max(peak, active);
      await g.promise;
      active--;
    })
  );
  await tick();
  assert.equal(active, 2);
  for (const g of gates) {
    g.resolve();
    await tick();
  }
  await Promise.all(ps);
  assert.equal(peak, 2);
});

test("readLimiter: lỗi (kể cả ném đồng bộ) không làm kẹt hàng đợi", async () => {
  const lim = createReadLimiter(1);
  const p1 = lim.run(async () => {
    throw new Error("boom1");
  });
  const p2 = lim.run(() => {
    throw new Error("boom2 sync");
  });
  const p3 = lim.run(async () => "ok");
  await assert.rejects(p1, /boom1/);
  await assert.rejects(p2, /boom2 sync/);
  assert.equal(await p3, "ok");
  assert.deepEqual(lim.stats(), { active: 0, queued: 0 });
});

test("readLimiter: max=Infinity chạy tất cả ngay (tắt giới hạn)", async () => {
  const lim = createReadLimiter(Infinity);
  let active = 0;
  const gates = Array.from({ length: 5 }, () => deferred());
  const ps = gates.map((g) =>
    lim.run(async () => {
      active++;
      await g.promise;
    })
  );
  await tick();
  assert.equal(active, 5);
  gates.forEach((g) => g.resolve());
  await Promise.all(ps);
});

test("readLimiter: waitedMs phản ánh thời gian chờ hàng đợi", async () => {
  let t = 1000;
  const lim = createReadLimiter(1, () => t);
  const g = deferred();
  const first = lim.run(async ({ waitedMs }) => (await g.promise, waitedMs));
  const second = lim.run(async ({ waitedMs }) => waitedMs);
  await tick();
  t = 1750;
  g.resolve();
  assert.equal(await first, 0);
  assert.equal(await second, 750);
});

test("withRetry: 429 hạn mức → ném ngay, không thử lại (không tốn thêm hạn mức)", async () => {
  let calls = 0;
  const err = { code: 429 };
  await assert.rejects(
    withRetry(async () => (calls++, Promise.reject(err)), { sleep: async () => {} }),
    (e) => e === err
  );
  assert.equal(calls, 1);
});

test("staleMaxMs: mặc định 10 phút; 0 = tắt; sai → mặc định", () => {
  assert.equal(staleMaxMs({}), DEFAULT_STALE_MAX_MS);
  assert.equal(DEFAULT_STALE_MAX_MS, 600_000);
  assert.equal(staleMaxMs({ SHEET_STALE_MAX_MS: "0" }), 0);
  assert.equal(staleMaxMs({ SHEET_STALE_MAX_MS: "120000" }), 120_000);
  assert.equal(staleMaxMs({ SHEET_STALE_MAX_MS: "" }), DEFAULT_STALE_MAX_MS);
  assert.equal(staleMaxMs({ SHEET_STALE_MAX_MS: "x" }), DEFAULT_STALE_MAX_MS);
});

test("pickStale: bản cũ trong hạn thì dùng được, kèm tuổi", () => {
  const entry = { at: 1_000, rows: ["a"] };
  const r = pickStale(entry, 1_000 + 120_000, 45_000, 600_000);
  assert.deepEqual(r, { rows: ["a"], ageMs: 120_000 });
});

test("pickStale: quá hạn staleMax → null", () => {
  const entry = { at: 0, rows: ["a"] };
  assert.equal(pickStale(entry, 600_001, 45_000, 600_000), null);
  assert.notEqual(pickStale(entry, 600_000, 45_000, 600_000), null);
});

test("pickStale: không có entry / cache tắt (ttl=0) / staleMax=0 → null", () => {
  assert.equal(pickStale(undefined, 10, 45_000, 600_000), null);
  assert.equal(pickStale(null, 10, 45_000, 600_000), null);
  assert.equal(pickStale({ at: 0, rows: [] }, 10, 0, 600_000), null);
  assert.equal(pickStale({ at: 0, rows: [] }, 10, 45_000, 0), null);
});

test("pickStale: đồng hồ lùi (age < 0) → null", () => {
  assert.equal(pickStale({ at: 5_000, rows: [] }, 1_000, 45_000, 600_000), null);
});

test("SheetsReadError: không có `code` (route sẽ trả 500, không phải 400), giữ tên sheet và nguyên nhân", () => {
  const cause = { code: 429, message: "Quota exceeded" };
  const e = new SheetsReadError("Chitiet_Giaohang", cause);
  assert.ok(e instanceof Error);
  assert.equal(e.name, "SheetsReadError");
  assert.equal(e.sheet, "Chitiet_Giaohang");
  assert.equal(e.code, undefined);
  assert.equal(e.cause, cause);
  assert.match(e.message, /Chitiet_Giaohang/);
});
