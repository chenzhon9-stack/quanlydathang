// Kiểm tra mọi route API đều có cổng xác thực. Chạy tự động trước `npm run build` (prebuild)
// để một route quên gọi requireAuth không thể lên production.
//
//   npm run check:routes
//   SKIP_ROUTE_CHECK=1 npm run build     # chỉ dùng khi khẩn cấp
//
// Quy tắc:
//  1. Mỗi handler (GET/POST/PUT/PATCH/DELETE...) phải gọi requireAuth / requireAdminVerified / requireAdmin
//     (hàm cục bộ bọc requireAdminVerified) / getCurrentUserVerified / requireVerifiedUser / verifySession.
//  2. Cấm getCurrentUser() đồng bộ trong route API (không đọc Sheet → khóa tài khoản không có hiệu lực).
//  3. Route công khai phải khai báo trong PUBLIC bên dưới.
//  4. File chỉ re-export handler từ route khác (alias) được bỏ qua — route gốc vẫn bị kiểm tra.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

if (process.env.SKIP_ROUTE_CHECK === "1") {
  console.warn("[check-routes] BỎ QUA (SKIP_ROUTE_CHECK=1)");
  process.exit(0);
}

const ROOT = "src/app/api";
const PUBLIC = new Set([
  "v1/auth/login/route.ts",
  "v1/auth/register/route.ts",
  "v1/auth/register/resend/route.ts",
  "v1/auth/register/verify/route.ts",
  "v1/auth/password/request/route.ts",
  "v1/auth/password/reset/route.ts",
]);
const GUARD =
  /\b(requireAuth|requireAdminVerified|requireAdmin|getCurrentUserVerified|requireVerifiedUser|verifySession)\s*\(/;
const FORBIDDEN = /\bgetCurrentUser\s*\(/;
const HANDLER = /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (name === "route.ts" || name === "route.js") yield p;
  }
}

const problems = [];
let files = 0;
let handlers = 0;

for (const file of walk(ROOT)) {
  files++;
  const rel = relative(ROOT, file).split(sep).join("/");
  const src = readFileSync(file, "utf8");
  if (PUBLIC.has(rel)) continue;

  if (FORBIDDEN.test(src)) {
    problems.push(`${rel}: dùng getCurrentUser() đồng bộ — đổi sang requireAuth(req) (@/lib/auth-guard)`);
  }

  const marks = [...src.matchAll(HANDLER)];
  if (!marks.length) {
    const reexport = /export\s*\{[^}]*\}\s*from\s*["']\.\.?\//.test(src);
    if (!reexport) problems.push(`${rel}: không tìm thấy handler nào và cũng không phải alias re-export`);
    continue;
  }
  marks.forEach((m, i) => {
    handlers++;
    const end = i + 1 < marks.length ? marks[i + 1].index : src.length;
    const body = src.slice(m.index, end);
    if (!GUARD.test(body)) {
      problems.push(`${rel}: handler ${m[1]} không gọi requireAuth()/requireAdminVerified()`);
    }
  });
}

if (problems.length) {
  console.error(`[check-routes] ${problems.length} vấn đề:`);
  for (const p of problems) console.error("  - " + p);
  process.exit(1);
}
console.log(`[check-routes] OK — ${files} route, ${handlers} handler đều có cổng xác thực (${PUBLIC.size} route công khai).`);
