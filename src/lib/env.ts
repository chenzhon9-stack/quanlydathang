/**
 * Cấu hình môi trường liên quan xác thực — gom một chỗ, hàm thuần (nhận `env` làm tham số)
 * để test được bằng `node --test`.
 *
 * LƯU Ý QUAN TRỌNG về salt mật khẩu:
 *  - Hash mật khẩu trong sheet `User` là SHA-256(email:mật khẩu:salt), do GAS và Vercel dùng CHUNG.
 *  - Đổi giá trị salt = toàn bộ người dùng không đăng nhập được (cả web lẫn GAS).
 *  - Vì vậy module này CHỈ cảnh báo, không bao giờ tự đổi / chặn dựa trên giá trị salt.
 */

export type EnvLike = Record<string, string | undefined>;

export type AuthSaltSource =
  | "SECRET_SALT"
  | "GOOGLE_AUTH_SALT"
  | "SALT"
  | "SPREADSHEET_ID"
  | "NONE";

const clean = (v: string | undefined): string => String(v ?? "").trim();

/**
 * Thứ tự ưu tiên GIỮ NGUYÊN như bản cũ (auth.ts / password.service.ts / register.service.ts):
 * SECRET_SALT | GOOGLE_AUTH_SALT | SALT | GOOGLE_SHEETS_SPREADSHEET_ID | "".
 * Không trim giá trị trả về để hash trùng khít với hash đã lưu.
 */
export function getAuthSalt(env: EnvLike = process.env): string {
  return (
    env.SECRET_SALT ||
    env.GOOGLE_AUTH_SALT ||
    env.SALT ||
    env.GOOGLE_SHEETS_SPREADSHEET_ID ||
    ""
  );
}

export function authSaltSource(env: EnvLike = process.env): AuthSaltSource {
  if (env.SECRET_SALT) return "SECRET_SALT";
  if (env.GOOGLE_AUTH_SALT) return "GOOGLE_AUTH_SALT";
  if (env.SALT) return "SALT";
  if (env.GOOGLE_SHEETS_SPREADSHEET_ID) return "SPREADSHEET_ID";
  return "NONE";
}

function isTrue(v: string | undefined): boolean {
  return ["1", "true", "yes"].includes(clean(v).toLowerCase());
}

/** Route /api/v1/debug/* chỉ bật ở dev, hoặc production khi đặt ENABLE_DEBUG_ROUTES=1. */
export function isDebugRoutesEnabled(env: EnvLike = process.env): boolean {
  if (env.NODE_ENV !== "production") return true;
  return isTrue(env.ENABLE_DEBUG_ROUTES);
}

export type ConfigIssue = {
  code: string;
  severity: "error" | "warn";
  message: string;
};

/**
 * Kiểm tra cấu hình xác thực trên PRODUCTION. Không bao giờ trả về giá trị bí mật,
 * chỉ trả mã + mô tả để hiển thị cho admin / ghi log.
 */
export function evaluateAuthConfig(env: EnvLike = process.env): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  if (env.NODE_ENV !== "production") return issues;

  const secret = clean(env.AUTH_SECRET || env.TOKEN_SECRET || env.JWT_SECRET);
  if (!secret) {
    issues.push({
      code: "AUTH_SECRET_MISSING",
      severity: "error",
      message:
        "Chưa đặt AUTH_SECRET: không thể phát hành / xác thực phiên đăng nhập. Tạo bằng `openssl rand -hex 32`.",
    });
  } else if (secret.length < 16) {
    issues.push({
      code: "AUTH_SECRET_TOO_SHORT",
      severity: "error",
      message: "AUTH_SECRET dưới 16 ký tự nên bị từ chối. Dùng chuỗi ngẫu nhiên >= 32 ký tự.",
    });
  } else if (secret.length < 32) {
    issues.push({
      code: "AUTH_SECRET_SHORT",
      severity: "warn",
      message: "AUTH_SECRET nên có >= 32 ký tự ngẫu nhiên (đổi giá trị này chỉ làm mọi người phải đăng nhập lại).",
    });
  }

  const src = authSaltSource(env);
  if (src === "SPREADSHEET_ID" || src === "NONE") {
    issues.push({
      code: "AUTH_SALT_FALLBACK",
      severity: "warn",
      message:
        src === "NONE"
          ? "Không có salt mật khẩu nào được đặt."
          : "Salt mật khẩu đang lấy từ ID spreadsheet (không phải bí mật). " +
            "KHÔNG đổi salt một phía: hash đã lưu dùng chung với GAS, đổi là mọi người không đăng nhập được. " +
            "Muốn salt bí mật phải đổi cả GAS lẫn Vercel và cho người dùng đặt lại mật khẩu.",
    });
  }

  if (isTrue(env.ENABLE_DEBUG_ROUTES)) {
    issues.push({
      code: "DEBUG_ROUTES_ENABLED",
      severity: "warn",
      message: "ENABLE_DEBUG_ROUTES đang bật trên production. Tắt sau khi chẩn đoán xong.",
    });
  }
  if (isTrue(env.ALLOW_MOCK_LOGIN) || isTrue(env.ALLOW_LEGACY_UNSIGNED_TOKEN)) {
    issues.push({
      code: "DEV_FLAGS_SET",
      severity: "warn",
      message:
        "ALLOW_MOCK_LOGIN / ALLOW_LEGACY_UNSIGNED_TOKEN được đặt. Production bỏ qua chúng, nhưng nên xóa khỏi Vercel.",
    });
  }
  return issues;
}

let warned = false;
/** Ghi log cấu hình sai một lần cho mỗi instance (gọi ở đầu login). Không in giá trị bí mật. */
export function warnAuthConfigOnce(env: EnvLike = process.env): void {
  if (warned) return;
  warned = true;
  for (const i of evaluateAuthConfig(env)) {
    const line = `[Config] ${i.code}: ${i.message}`;
    if (i.severity === "error") console.error(line);
    else console.warn(line);
  }
}
