// Chạy: npm run test:unit   (cần Node >= 22.18, hoặc Node 22.6+ với --experimental-strip-types)
import test from "node:test";
import assert from "node:assert/strict";
import {
  isFormulaLike,
  neutralizeFormula,
} from "../src/lib/sheets/formula-guard.ts";

// [đầu vào, kết quả mong đợi]
const CASES = [
  // --- Phải được escape ---
  ["=1+1", "'=1+1"],
  ["=IMPORTDATA(\"http://x\")", "'=IMPORTDATA(\"http://x\")"],
  ["=HYPERLINK(\"http://x\",\"a\")", "'=HYPERLINK(\"http://x\",\"a\")"],
  ["@SUM(A1)", "'@SUM(A1)"],
  ["+cmd|' /C calc'!A0", "'+cmd|' /C calc'!A0"],
  ["-cmd|' /C calc'!A0", "'-cmd|' /C calc'!A0"],
  ["- ghi chú dạng gạch đầu dòng", "'- ghi chú dạng gạch đầu dòng"],
  ["--", "'--"],
  ["+84 912 345 678", "'+84 912 345 678"],
  ["\t=1+1", "'\t=1+1"],
  ["\r=1+1", "'\r=1+1"],
  ["  =1+1", "'  =1+1"],

  // --- Giữ nguyên ---
  ["-", "-"], // DM_GiaMua.DonGia của hàng khuyến mại
  [" - ", " - "],
  ["-5", "-5"],
  ["-1,5", "-1,5"],
  ["-1.5", "-1.5"],
  ["-.5", "-.5"],
  ["+84912345678", "+84912345678"],
  ["", ""],
  ["   ", "   "],
  ["abc", "abc"],
  ["CT-251212-0002", "CT-251212-0002"],
  ["bs40r|bs", "bs40r|bs"],
  ["a=b", "a=b"],
  ["2026-12-06", "2026-12-06"],
  ["{\"hoTen\":\"A\"}", "{\"hoTen\":\"A\"}"],
  ["Mức 1: 6000t ck 30k\nMức 2: 7000t ck 40k", "Mức 1: 6000t ck 30k\nMức 2: 7000t ck 40k"],
  ["–", "–"], // en-dash không phải công thức
  ["'=1+1", "'=1+1"], // đã escape -> idempotent
];

for (const [input, expected] of CASES) {
  test(`neutralizeFormula(${JSON.stringify(input)})`, () => {
    assert.equal(neutralizeFormula(input), expected);
  });
}

test("idempotent: gọi hai lần không escape lần hai", () => {
  for (const [input] of CASES) {
    const once = neutralizeFormula(input);
    assert.equal(neutralizeFormula(once), once);
  }
});

test("isFormulaLike không ném lỗi với giá trị không phải chuỗi", () => {
  assert.equal(isFormulaLike(/** @type {any} */ (null)), false);
  assert.equal(isFormulaLike(/** @type {any} */ (undefined)), false);
  assert.equal(isFormulaLike(/** @type {any} */ (5)), false);
});
