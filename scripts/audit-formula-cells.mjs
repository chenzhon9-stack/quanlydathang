// Quét CHỈ ĐỌC: tìm ô đang là CÔNG THỨC (bắt đầu bằng "=") trong các tab nghiệp vụ.
// Dùng để phát hiện dữ liệu cũ đã bị formula injection. Không ghi gì vào Sheet.
//
// Chạy (cần đã `npm install`, và biến môi trường giống app):
//   GOOGLE_SERVICE_ACCOUNT_EMAIL=... GOOGLE_PRIVATE_KEY="..." \
//   GOOGLE_SHEETS_SPREADSHEET_ID=... npm run audit:formula
//
// Tuỳ chọn:
//   AUDIT_SHEETS="DonHang_Chitiet,Chitiet_Giaohang"   chỉ quét các tab này (mặc định: tất cả)
//   AUDIT_MAX_SAMPLES=5                                số ô mẫu in ra mỗi (tab, cột)
//
// Bảo mật đầu ra: tab User / PasswordReset chỉ in SỐ LƯỢNG, không in nội dung ô.
import { google } from "googleapis";

const SENSITIVE_TABS = new Set(["User", "PasswordReset"]);
const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
const key = (process.env.GOOGLE_PRIVATE_KEY || "").replace(/\\n/g, "\n");
const spreadsheetId = process.env.AUDIT_SPREADSHEET_ID || process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
const maxSamples = Number(process.env.AUDIT_MAX_SAMPLES || 5);

if (!email || !key || !spreadsheetId) {
  console.error("Thiếu GOOGLE_SERVICE_ACCOUNT_EMAIL / GOOGLE_PRIVATE_KEY / GOOGLE_SHEETS_SPREADSHEET_ID");
  process.exit(1);
}

function colLetter(idx) {
  let n = idx + 1;
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

const auth = new google.auth.JWT({
  email,
  key,
  scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
});
const sheets = google.sheets({ version: "v4", auth });

const meta = await sheets.spreadsheets.get({
  spreadsheetId,
  fields: "sheets.properties.title",
});
let titles = (meta.data.sheets || []).map((s) => s.properties.title);
if (process.env.AUDIT_SHEETS) {
  const want = new Set(process.env.AUDIT_SHEETS.split(",").map((x) => x.trim()));
  titles = titles.filter((t) => want.has(t));
}

let grandTotal = 0;
for (const title of titles) {
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `'${title.replace(/'/g, "''")}'`,
    valueRenderOption: "FORMULA",
  });
  const rows = res.data.values || [];
  if (rows.length < 2) continue;
  const headers = rows[0].map((h) => String(h ?? "").trim());
  /** @type {Map<string, {count:number, samples:string[]}>} */
  const byCol = new Map();
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r] || [];
    for (let c = 0; c < row.length; c++) {
      const v = row[c];
      if (typeof v === "string" && v.trimStart().startsWith("=")) {
        const name = headers[c] || `(cột ${colLetter(c)})`;
        const e = byCol.get(name) || { count: 0, samples: [] };
        e.count += 1;
        if (e.samples.length < maxSamples) {
          const addr = `${colLetter(c)}${r + 1}`;
          e.samples.push(
            SENSITIVE_TABS.has(title) ? addr : `${addr}: ${v.slice(0, 60).replace(/\s+/g, " ")}`
          );
        }
        byCol.set(name, e);
      }
    }
  }
  if (!byCol.size) continue;
  console.log(`\n[${title}]`);
  for (const [name, e] of byCol) {
    grandTotal += e.count;
    console.log(`  ${name}: ${e.count} ô công thức`);
    for (const s of e.samples) console.log(`    - ${s}`);
  }
}

console.log(
  grandTotal
    ? `\nTổng ${grandTotal} ô bắt đầu bằng "=". Ô nằm ở cột KHÔNG được thiết kế để chứa công thức là đáng nghi — kiểm tra thủ công, không tự động sửa.`
    : "\nKhông tìm thấy ô công thức nào."
);
