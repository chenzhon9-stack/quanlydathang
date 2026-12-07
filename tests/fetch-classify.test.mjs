import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyFailure,
  describeWriteFailure,
  MSG_UNAVAILABLE,
  MSG_AUTH,
  MSG_WRITE_NOT_SAVED,
  MSG_WRITE_UNKNOWN,
} from "../src/lib/fetch-classify.ts";
import { filterRowsByOrderId } from "../src/lib/delivery-filter.ts";

const ok = { success: true, data: { items: [] } };
const err = (code, message) => ({ success: false, error: { code, message } });

test("2xx + success:true → thành công (null)", () => {
  assert.equal(classifyFailure(200, ok), null);
  assert.equal(classifyFailure(201, ok), null);
});

test("503 AUTH_UNAVAILABLE → unavailable (thử lại được), KHÔNG phải auth", () => {
  const f = classifyFailure(503, err("AUTH_UNAVAILABLE", "x"));
  assert.equal(f.kind, "unavailable");
  assert.equal(f.status, 503);
  assert.equal(f.code, "AUTH_UNAVAILABLE");
  assert.equal(f.message, MSG_UNAVAILABLE);
});

test("mất mạng (status 0) và 5xx → unavailable", () => {
  assert.equal(classifyFailure(0, undefined).kind, "unavailable");
  assert.equal(classifyFailure(500, err("SYSTEM_UNEXPECTED_ERROR", "x")).kind, "unavailable");
  assert.equal(classifyFailure(502, undefined).kind, "unavailable");
  assert.equal(classifyFailure(504, undefined).kind, "unavailable");
});

test("phản hồi KHÔNG phải JSON (vd. trang HTML) dù status 200/4xx → unavailable", () => {
  assert.equal(classifyFailure(200, undefined).kind, "unavailable");
  assert.equal(classifyFailure(200, null).kind, "unavailable");
  assert.equal(classifyFailure(404, undefined).kind, "unavailable");
  assert.equal(classifyFailure(200, "<html>").kind, "unavailable");
});

test("401 → auth (giữ mã để api-client quyết định đăng xuất)", () => {
  const f = classifyFailure(401, err("SESSION_REVOKED", "x"));
  assert.equal(f.kind, "auth");
  assert.equal(f.code, "SESSION_REVOKED");
  assert.equal(f.message, MSG_AUTH);
  assert.equal(classifyFailure(401, undefined).kind, "auth");
});

test("403 → forbidden, ưu tiên message của API", () => {
  const f = classifyFailure(403, err("PERMISSION_DENIED", "Không có quyền xem giao hàng"));
  assert.equal(f.kind, "forbidden");
  assert.equal(f.message, "Không có quyền xem giao hàng");
  assert.match(classifyFailure(403, undefined).message, /quyền/);
});

test("400/404 có JSON lỗi → http, dùng message API", () => {
  const f = classifyFailure(404, err("NOT_FOUND", "Không tìm thấy đơn"));
  assert.equal(f.kind, "http");
  assert.equal(f.message, "Không tìm thấy đơn");
  assert.equal(classifyFailure(400, err("VALIDATION_ERROR", "")).message, "Yêu cầu không thành công (mã lỗi 400).");
});

test("200 nhưng success:false → http (không coi là thành công)", () => {
  const f = classifyFailure(200, err("X", "lỗi nghiệp vụ"));
  assert.equal(f.kind, "http");
  assert.equal(f.message, "lỗi nghiệp vụ");
  assert.notEqual(classifyFailure(200, { data: [] }), null); // thiếu success:true
});

test("filterRowsByOrderId: lọc đúng đơn, không phân biệt hoa/thường/khoảng trắng", () => {
  const rows = [
    { orderId: "DH-001", id: 1 },
    { orderId: "dh-001 ", id: 2 },
    { orderId: "DH-002", id: 3 },
    { orderId: undefined, id: 4 },
    { orderId: null, id: 5 },
  ];
  assert.deepEqual(filterRowsByOrderId(rows, "DH-001").map((r) => r.id), [1, 2]);
  assert.deepEqual(filterRowsByOrderId(rows, " dh-002 ").map((r) => r.id), [3]);
  assert.deepEqual(filterRowsByOrderId(rows, "DH-999"), []);
});

test("filterRowsByOrderId: orderId rỗng/undefined → không lọc (giữ hành vi cũ)", () => {
  const rows = [{ orderId: "A" }, { orderId: "B" }];
  assert.equal(filterRowsByOrderId(rows, undefined), rows);
  assert.equal(filterRowsByOrderId(rows, ""), rows);
  assert.equal(filterRowsByOrderId(rows, "   "), rows);
});

test("describeWriteFailure: chỉ 503 AUTH_UNAVAILABLE mới chắc chắn CHƯA lưu", () => {
  assert.equal(
    describeWriteFailure(classifyFailure(503, err("AUTH_UNAVAILABLE", "x"))),
    MSG_WRITE_NOT_SAVED
  );
});

test("describeWriteFailure: mất mạng / 5xx / HTML → chưa rõ đã lưu hay chưa", () => {
  for (const [st, body] of [
    [0, undefined],
    [500, err("SYSTEM_UNEXPECTED_ERROR", "x")],
    [502, undefined],
    [504, undefined],
    [503, undefined], // 503 không phải từ cổng xác thực (vd. nền tảng) → không khẳng định
    [200, undefined],
  ]) {
    assert.equal(describeWriteFailure(classifyFailure(st, body)), MSG_WRITE_UNKNOWN, `status ${st}`);
  }
});

test("describeWriteFailure: 401/403/lỗi nghiệp vụ giữ nguyên message", () => {
  assert.equal(describeWriteFailure(classifyFailure(401, undefined)), MSG_AUTH);
  assert.equal(
    describeWriteFailure(classifyFailure(403, err("PERMISSION_DENIED", "Không có quyền"))),
    "Không có quyền"
  );
  assert.equal(
    describeWriteFailure(classifyFailure(400, err("VALIDATION_ERROR", "Thiếu mã NCC"))),
    "Thiếu mã NCC"
  );
});
