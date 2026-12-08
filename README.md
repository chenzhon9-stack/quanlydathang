# Quản lý Đặt hàng (quanlydathang)

Next.js 15 (App Router) chạy trên Vercel, dùng Google Sheets làm cơ sở dữ liệu qua Service Account.
Kiến trúc V21 → Strangler: giao diện và API mới, dữ liệu và một phần xử lý (gửi mail, PDF) vẫn dùng chung với hệ thống GAS.

## Kiến trúc

```
UI (src/app, src/components)
  → API route (src/app/api/v1/**)         xác thực + phân quyền
    → Service (src/services)              nghiệp vụ
      → Repository / Mapper               đọc và chuẩn hóa dữ liệu
        → Sheets DAL (src/lib/sheets)     đọc/ghi, cache, khóa ghi, bộ đếm mã
          → Google Sheets
```

- Xác thực: token ký HMAC (`vh2.<payload>.<chữ ký>`, hiệu lực 8 giờ), lưu ở trình duyệt, gửi qua header `Authorization: Bearer`.
- Cổng xác thực route API: `requireAuth(req)` (`src/lib/auth-guard.ts`). Luôn đọc sheet User (cache ~30 giây) nên khóa
  tài khoản / đổi mật khẩu có hiệu lực ngay; role và quyền được làm mới từ Sheet. Khi Google Sheets lỗi: route ghi trả
  **503 `AUTH_UNAVAILABLE`** (không ghi gì), route đọc dùng cache cũ tối đa 60 giây rồi 503. 503 không làm giao diện đăng xuất.
- `npm run check:routes` (tự chạy trước `npm run build`) báo lỗi nếu route nào thiếu cổng xác thực hoặc dùng `getCurrentUser()` đồng bộ.
- Mật khẩu: định dạng V21 (SHA-256 `email:mật khẩu:salt`), dùng chung sheet `User` với GAS.
- Phân quyền: vai trò + quyền đọc từ các tab `Roles`, `Permissions`, `RolePermissions`, `UserRoles`; phạm vi dữ liệu theo vai trò (`src/lib/scope.ts`).
- Ghi Sheets dùng `USER_ENTERED`; chuỗi tự do được chống formula injection (`src/lib/sheets/formula-guard.ts`).
- Service Account có quyền **đọc và ghi** (`spreadsheets`).

## Biến môi trường

Xem `.env.example` (có chú thích từng biến). Bắt buộc trên production:

| Biến | Ý nghĩa |
|---|---|
| `GOOGLE_SHEETS_SPREADSHEET_ID` (hoặc `_<năm>`) | Spreadsheet dữ liệu |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY` | Service Account |
| `AUTH_SECRET` | Khóa ký phiên, >= 32 ký tự ngẫu nhiên |
| `SECRET_SALT` | Salt mật khẩu, **phải trùng GAS** (xem cảnh báo dưới) |

Tùy chọn: `AUTH_READ_STALE_GRACE_MS`, `AUTH_REFRESH_ROLES`, `GAS_SEND_ORDER_URL`, `WEBHOOK_SECRET`, `SMTP_*`, `NEXT_PUBLIC_EXPORT_OWNER_EMAIL`, `ENABLE_DEBUG_ROUTES`, `BOOTSTRAP_ADMIN_EMAIL`, `SHEET_CACHE_TTL_MS`.

Cấu hình xác thực sai trên production được ghi log một lần khi có đăng nhập (`[Config] ...`) và hiện ở
`GET /api/v1/admin/system/properties` (trường `configIssues`, chỉ admin).

### Cảnh báo về salt mật khẩu

Hash mật khẩu trong sheet `User` do **cả GAS lẫn Vercel** tạo và kiểm tra. **Không đổi `SECRET_SALT`** nếu chưa có kế hoạch
đặt lại mật khẩu cho toàn bộ người dùng: đổi một phía là mọi người không đăng nhập được. Nếu chưa đặt biến này, app dùng
`GOOGLE_SHEETS_SPREADSHEET_ID` làm salt (giống GAS khi chưa có Script Property).

## Route chẩn đoán

`/api/v1/debug/*` (sheets, sheet-cache, send-env) chỉ chạy khi không phải production, hoặc khi đặt `ENABLE_DEBUG_ROUTES=1`.

Production mặc định trả 404. Bật tạm khi cần chẩn đoán, xong thì gỡ biến và redeploy.

## Admin đầu tiên (`BOOTSTRAP_ADMIN_EMAIL`)

Khi sheet `User` **đã có người**, đăng ký mới luôn là `VIEWER` / `Pending` (chờ admin duyệt).
Khi sheet `User` **trống** (môi trường mới), chỉ email trùng `BOOTSTRAP_ADMIN_EMAIL` được đăng ký và trở thành `ADMIN`;
biến trống hoặc email khác thì đăng ký bị chặn và log ghi `[register] BOOTSTRAP_BLOCKED`.

## OTP (đếm lần nhập sai)

Đổi mật khẩu và đăng ký xác minh OTP qua `src/services/otp-verify.ts` (quyết định thuần ở `src/lib/otp-attempts.ts`):
sai **5 lần** trên OTP mới nhất của (email, mục đích) thì khóa — kể cả nhập đúng — cho tới khi xin mã mới (giống GAS `verifyOtp_`).
Số lần sai lưu ở cột **`Attempts`** của tab `PasswordReset` (thêm tay vào cuối dòng tiêu đề; GAS đọc theo tên header nên không ảnh hưởng).
Chưa có cột → chỉ đếm trong bộ nhớ từng instance (yếu) và log `OTP_ATTEMPTS_COLUMN_MISSING`. OTP vẫn lưu plaintext vì GAS so sánh trực tiếp.

## Chạy local

```bash
npm install
cp .env.example .env.local   # điền giá trị thật
npm run dev
```

Không có Service Account: app dùng dữ liệu mẫu (`src/mocks`) và tài khoản mock chỉ khi `NODE_ENV !== production`.

## Kiểm thử và công cụ

```bash
npm run test:unit        # test thuần (Node >= 22.18), thư mục tests/
npm run check:routes    # mọi route API phải có requireAuth (chạy tự động trước build)
npm run audit:formula    # quét CHỈ ĐỌC: ô công thức trong dữ liệu cũ (cần biến môi trường Sheets)
npm run build
```

## Triển khai (Vercel)

1. Đặt các biến môi trường ở trên (Settings → Environment Variables).
2. Push lên GitHub, Vercel tự build và deploy.
3. Sau khi đổi biến `NEXT_PUBLIC_*` phải redeploy (giá trị được nhúng lúc build).

## CI (GitHub Actions)

`.github/workflows/ci.yml` chạy cho mỗi pull request và mỗi lần push vào `main`:

| Job | Làm gì | Chặn merge? |
|---|---|---|
| `verify` | `npm ci` → `npm run check:routes` → `npm run test:unit` | Có (khi bật branch protection) |
| `typecheck` | `npm run typecheck` (`tsc --noEmit`) | Chỉ khi biến repository `TYPECHECK_BLOCKING=true` |

Chạy cục bộ trước khi push: `npm run check:routes && npm run test:unit && npm run typecheck`.

## Đọc Sheets nhanh & ổn định (Phase 8)

- **Single-flight**: nhiều request cùng cần 1 sheet khi cache trống chỉ tạo 1 lượt đọc (`src/lib/sheets/read-policy.ts`, dùng trong `dal.ts`). Lượt đọc `noCache`/`range` không nhập chung (cần dữ liệu tươi, vd. đếm OTP).
- **Cache theo tầng**: sheet giao dịch giữ `SHEET_CACHE_TTL_MS` (mặc định 45 giây); sheet danh mục (`DM_KhachHang`, `DM_Xe`, `DM_HangHoa`, `DM_NCC`, `DM_HinhThucVanTai`, `DM_DonViVanTai`, `Vung`, `NCC_Hanghoa`) giữ `SHEET_CACHE_MASTER_TTL_MS` (mặc định 300000 = 5 phút). `User`, `UserRoles`, `RolePermissions`, `DM_GiaMua` KHÔNG thuộc nhóm danh mục. `SHEET_CACHE_TTL_MS=0` tắt cache mọi sheet. Sau mỗi lần ghi trên instance, cache sheet đó được xóa như trước; instance khác thấy thay đổi sau tối đa TTL.
- **Xác thực song song**: `verifySession` đọc `User`, `UserRoles`, `RolePermissions` cùng lúc (trước đây nối tiếp).
- **Retry khi đọc**: 500/502/503/504 và lỗi mạng thử lại tối đa 2 lần (chờ ~0,3 s rồi ~0,9 s). 429 (hạn mức đọc theo phút) KHÔNG retry (Phase 8c). Ghi KHÔNG tự thử lại.
- **Log hiệu năng** (Vercel → Logs): `[perf] sheet read chậm …` (≥ 800 ms), `[perf] verifySession chậm …` (≥ 500 ms), `[sheet-read] retry …`. Đặt `SHEET_CACHE_DEBUG=1` để log mọi lượt đọc kèm ms.

### Giới hạn đọc sheet lớn (Phase 8b)

- `DonHang`, `DonHang_Chitiet`, `Chitiet_Giaohang`, `NCC_CongNo`, `AuditLog` được đọc **từng sheet một lần trong mỗi instance** (hàng đợi FIFO). Sheet nhỏ (danh mục, kế hoạch, công nợ…) không bị giới hạn nên không phải chờ phía sau sheet lớn.
- Biến `SHEETS_HEAVY_READ_CONCURRENCY`: mặc định `1`; đặt `2` để cho đọc 2 sheet lớn cùng lúc; đặt `0` để tắt hoàn toàn giới hạn (hành vi như Phase 8).
- Log `(chờ hàng đợi Nms)` cho biết một lượt đọc đã đợi bao lâu trước khi chạy.

### Khi Sheets lỗi: không dữ liệu giả, dùng bản cũ (Phase 8c)

- `DeliveryRepository`, `DetailRepository`, `OrderRepository`: khi Sheets ĐÃ cấu hình mà đọc lỗi (vd. 429 "Read requests per minute per user") thì **ném `SheetsReadError`** (API trả 500, giao diện hiện cảnh báo + nút thử lại) — trước đây trả dữ liệu mock hoặc danh sách rỗng với mã 200. Mock chỉ còn khi Sheets chưa cấu hình (dev).
- **stale-if-error**: nếu còn bản cache cũ ≤ `SHEET_STALE_MAX_MS` (mặc định 600000 = 10 phút; `0` = tắt) thì dùng bản đó khi đọc lỗi (log `[sheet-cache] STALE-ON-ERROR`). Sau mỗi lần ghi cache sheet đó bị xóa, nên không bao giờ trả dữ liệu trước-khi-ghi.
