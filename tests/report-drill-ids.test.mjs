import test from "node:test";
import assert from "node:assert/strict";
import { dynamicGroupBy, NONE_ID } from "../src/lib/reports/dynamic-group.ts";

const M = [
  { field: "thucGiao", agg: "SUM" },
  { field: "soChuyenGiao", agg: "SUM" },
];

test("_ids: giữ mọi mã của nhóm khi trùng tên hiển thị", () => {
  const rows = [
    { hangHoa: "Xm A", MaHH: "H1", thucGiao: 10, soChuyenGiao: 1 },
    { hangHoa: "Xm A", MaHH: "H9", thucGiao: 5, soChuyenGiao: 1 },
  ];
  const [g] = dynamicGroupBy(rows, ["hangHoa"], M, true);
  assert.equal(g.thucGiao, 15);
  assert.deepEqual(g._ids.hangHoa, ["H1", "H9"]);
});

test("_ids: mã trống → NONE_ID (không bỏ chiều khi drill-down)", () => {
  const rows = [{ htvt: "—", MaHTVT: "", thucGiao: 3, soChuyenGiao: 1 }];
  const [g] = dynamicGroupBy(rows, ["htvt"], M, true);
  assert.deepEqual(g._ids.htvt, [NONE_ID]);
});

test("không withIds → shape cũ (không có _ids)", () => {
  const rows = [{ hangHoa: "A", MaHH: "H1", thucGiao: 1, soChuyenGiao: 1 }];
  const [g] = dynamicGroupBy(rows, ["hangHoa"], M);
  assert.equal("_ids" in g, false);
});

test("groupKeys rỗng → một dòng tổng", () => {
  const rows = [
    { thucGiao: 2, soChuyenGiao: 1 },
    { thucGiao: 3, soChuyenGiao: 1 },
  ];
  const out = dynamicGroupBy(rows, [], M, true);
  assert.equal(out.length, 1);
  assert.equal(out[0].thucGiao, 5);
});
