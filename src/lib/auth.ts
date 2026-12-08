import { createHash, createHmac, timingSafeEqual } from "crypto";
import { MOCK_USERS } from "@/mocks/data";
import type { UserContext, AccessScope, Role } from "@/types";
import {
  normalizeRole,
  permissionsForRole,
  prewarmRbacCaches,
  resolvePermissionsFromSheets,
} from "@/lib/permissions";
import { isSheetsConfigured } from "@/lib/sheets/client";
import { readSheetAsObjects } from "@/lib/sheets/dal";
import { SHEETS } from "@/lib/sheets/constants";
import { getAuthSalt as envAuthSalt, warnAuthConfigOnce } from "@/lib/env";
import {
  bearerFromHeader,
  decideOnVerifyError,
  modeForMethod,
  readGraceMs,
  sessionFailure,
  type SessionFailCode,
  type SessionMode,
} from "@/lib/session-policy";
/** Email bị cấm truy cập ứng dụng (đăng ký, đăng nhập và xác thực session). */
const BLOCKED_AUTH_EMAILS = new Set([
  "dvviethai@gmail.com",
  "viethai2999@gmail.com",
]);
export function isBlockedAuthEmail(email: string): boolean {
  return BLOCKED_AUTH_EMAILS.has(String(email || "").trim().toLowerCase());
}


/**
 * Stateless session token — bắt buộc trên Vercel serverless.
 *
 * Token (P0):
 *   vh2.<base64url JSON { user, exp, sv }>.<base64url HMAC-SHA256>
 * HMAC secret: AUTH_SECRET | TOKEN_SECRET | (SECRET_SALT+SPREADSHEET_ID)
 *
 * Login: ưu tiên sheet User.
 * Mock chỉ khi ALLOW_MOCK_LOGIN=true hoặc (dev + chưa cấu hình Sheets).
 * Password: V21 SHA-256(email:plain:salt) hoặc legacy.
 */

/** TTL JWT — export để login/route và chỗ khác dùng chung (tránh hardcode lệch). */
export const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;

/** true khi NODE_ENV=production */
function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

/**
 * Cho phép mock login?
 * - ALLOW_MOCK_LOGIN=true → luôn (dev tường minh)
 * - production → không
 * - đã cấu hình Sheets → không
 * - còn lại (local chưa Sheets) → có
 */
function allowMockLogin(): boolean {
  // P0: production tuyệt đối không mock, kể cả ALLOW_MOCK_LOGIN=true
  if (isProduction()) return false;
  const flag = String(process.env.ALLOW_MOCK_LOGIN || "").toLowerCase();
  if (flag === "1" || flag === "true" || flag === "yes") return true;
  if (isSheetsConfigured()) return false;
  return true;
}

/**
 * Secret ký token.
 * Production: BẮT BUỘC AUTH_SECRET | TOKEN_SECRET | JWT_SECRET (đủ dài).
 * Không suy ra từ SPREADSHEET_ID (public) + SECRET_SALT (có thể rỗng).
 * Dev: cho phép derived để local chạy không cần env đầy đủ.
 */
function getTokenSecret(): string {
  const s = (
    process.env.AUTH_SECRET ||
    process.env.TOKEN_SECRET ||
    process.env.JWT_SECRET ||
    ""
  ).trim();
  if (s) {
    if (isProduction() && s.length < 16) {
      console.error(
        "[Auth] AUTH_SECRET quá ngắn (<16). Từ chối ký/verify trên production."
      );
      return "";
    }
    return s;
  }
  // Production: không fallback — buộc cấu hình
  if (isProduction()) {
    console.error(
      "[Auth] AUTH_SECRET bắt buộc trên production. Không dùng SECRET_SALT/SPREADSHEET_ID."
    );
    return "";
  }
  // Dev only
  const derived =
    (process.env.SECRET_SALT || "") +
    ":" +
    (process.env.GOOGLE_SHEETS_SPREADSHEET_ID || "local-dev");
  return derived;
}

function b64urlFromBuf(buf: Buffer): string {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function b64urlToBuf(s: string): Buffer {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + pad;
  return Buffer.from(b64, "base64");
}

function signPayloadB64(payloadB64: string, secret: string): string {
  const mac = createHmac("sha256", secret).update(payloadB64).digest();
  return b64urlFromBuf(mac);
}

function safeEqualB64(a: string, b: string): boolean {
  try {
    const ba = b64urlToBuf(a);
    const bb = b64urlToBuf(b);
    if (ba.length !== bb.length) return false;
    return timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

/** Tạo token đã ký vh2.payload.sig */
function issueToken(payload: TokenPayload): string {
  const secret = getTokenSecret();
  if (!secret) {
    throw new Error(
      "AUTH_SECRET chưa cấu hình — không thể phát hành token an toàn. Set AUTH_SECRET trên Vercel."
    );
  }
  const payloadB64 = b64urlEncode(payload);
  const sig = signPayloadB64(payloadB64, secret);
  return `vh2.${payloadB64}.${sig}`;
}

/**
 * Giải mã + kiểm tra chữ ký.
 * - vh2: bắt buộc HMAC đúng
 * - vh1: chỉ khi ALLOW_LEGACY_UNSIGNED_TOKEN=true và không production (chuyển tiếp)
 */
function parseTokenPayload(token: string | null): TokenPayload | null {
  if (!token) return null;
  const secret = getTokenSecret();

  if (token.startsWith("vh2.")) {
    const rest = token.slice(4);
    const dot = rest.lastIndexOf(".");
    if (dot <= 0) return null;
    const payloadB64 = rest.slice(0, dot);
    const sig = rest.slice(dot + 1);
    if (!secret) return null;
    const expect = signPayloadB64(payloadB64, secret);
    if (!safeEqualB64(sig, expect)) {
      console.info("[Auth] token signature invalid");
      return null;
    }
    const payload = b64urlDecode<TokenPayload>(payloadB64);
    if (!payload?.user?.email || !payload.exp) return null;
    if (payload.exp < Date.now()) return null;
    return payload;
  }

  // Legacy unsigned vh1 — tắt trên production
  if (token.startsWith("vh1.")) {
    const allowLegacy =
      String(process.env.ALLOW_LEGACY_UNSIGNED_TOKEN || "").toLowerCase() ===
        "true" ||
      String(process.env.ALLOW_LEGACY_UNSIGNED_TOKEN || "") === "1";
    if (isProduction() || !allowLegacy) {
      console.info("[Auth] rejected unsigned vh1 token");
      return null;
    }
    const payload = b64urlDecode<TokenPayload>(token.slice(4));
    if (!payload?.user?.email || !payload.exp) return null;
    if (payload.exp < Date.now()) return null;
    return payload;
  }

  return null;
}


/** Cache dòng User theo email — giảm spam Sheets khi /me / admin verify. */
const USER_ROW_TTL_MS = 30_000;
const userRowCache = new Map<
  string,
  { row: Record<string, string>; sheet: string; exp: number }
>();

/** Xóa cache user (sau đổi MK / khóa / admin update). */
export function invalidateUserRowCache(email?: string): void {
  if (!email) {
    userRowCache.clear();
    return;
  }
  userRowCache.delete(String(email).toLowerCase().trim());
}

function b64urlEncode(obj: unknown): string {
  const json = JSON.stringify(obj);
  return Buffer.from(json, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function b64urlDecode<T>(s: string): T | null {
  try {
    const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + pad;
    const json = Buffer.from(b64, "base64").toString("utf8");
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

type TokenPayload = {
  user: UserContext;
  exp: number;
  /** Session version — fingerprint mật khẩu lúc login; đổi MK / khóa → token cũ invalid */
  sv?: string;
};

/** Fingerprint ổn định từ ô Password (không lưu plain). */
function passwordFingerprint(sheetPass: string): string {
  const s = String(sheetPass || "").trim();
  if (!s) return "0";
  return createHash("sha256").update(s, "utf8").digest("hex").slice(0, 12);
}

function pick(row: Record<string, string>, keys: string[]): string {
  for (const k of keys) {
    if (row[k] != null && String(row[k]).trim() !== "")
      return String(row[k]).trim();
    const found = Object.keys(row).find(
      (h) => h.toLowerCase().replace(/\s/g, "") === k.toLowerCase().replace(/\s/g, "")
    );
    if (found && row[found] != null && String(row[found]).trim() !== "")
      return String(row[found]).trim();
  }
  return "";
}

/** V21 verifyUserManual — TrangThai + HoatDong */
function checkUserStatus(row: Record<string, string>): { ok: boolean; reason?: string } {
  const trangThai = pick(row, ["TrangThai", "Status", "Trạng thái"]) || "Approved";
  const tt = trangThai.trim();
  if (tt === "Pending")
    return { ok: false, reason: "Tài khoản đang chờ admin duyệt." };
  if (tt === "Rejected")
    return { ok: false, reason: "Tài khoản đã bị từ chối." };
  if (tt === "Locked" || tt.toLowerCase() === "locked")
    return { ok: false, reason: "Tài khoản đang bị khóa." };

  const active = pick(row, ["HoatDong", "Active", "IsActive", "Hoạt động"]).toLowerCase();
  if (["false", "0", "no", "không", "khoa", "khóa"].includes(active)) {
    return { ok: false, reason: "Tài khoản chưa kích hoạt hoặc đã bị khóa." };
  }
  return { ok: true };
}

function isActiveUser(row: Record<string, string>): boolean {
  return checkUserStatus(row).ok;
}

/**
 * V21 _hashPassword_(email, plain):
 * SHA-256( email_lower + ":" + plain + ":" + salt )
 * salt = SECRET_SALT | SALT | SPREADSHEET_ID (Script Properties)
 */
function getAuthSalt(): string {
  return envAuthSalt();
}

/** Giống Utilities.computeDigest SHA_256 → hex lowercase từng byte */
function hashPasswordV21(email: string, plain: string, salt?: string): string {
  const e = String(email || "").toLowerCase().trim();
  const p = String(plain || "");
  const s = salt ?? getAuthSalt();
  const raw = `${e}:${p}:${s}`;
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

function passwordMatches(
  sheetPass: string,
  email: string,
  input: string
): boolean {
  if (!sheetPass) return false;
  const stored = sheetPass.trim();
  const plain = String(input);

  // 1) V21 canonical hash
  const hashed = hashPasswordV21(email, plain);
  if (stored === hashed || stored.toLowerCase() === hashed) return true;

  // 2) Thử salt = spreadsheet id tường minh (nếu env khác)
  const ssid = process.env.GOOGLE_SHEETS_SPREADSHEET_ID || "";
  if (ssid && getAuthSalt() !== ssid) {
    const h2 = hashPasswordV21(email, plain, ssid);
    if (stored === h2 || stored.toLowerCase() === h2) return true;
  }

  // 3) Legacy plain (chỉ khi sheet chưa migrate hash)
  if (stored === plain || stored === plain.trim()) return true;

  return false;
}

function userFromSheetRow(row: Record<string, string>): UserContext | null {
  const email = pick(row, ["Email", "email", "E-mail"]).toLowerCase();
  if (!email || !email.includes("@")) return null;
  const role = normalizeRole(pick(row, ["Role", "VaiTro", "Vai trò", "role"]));
  return {
    email,
    role,
    quanly: pick(row, ["Quanly", "QuanLy", "Quản lý", "quanly"]) || "",
    hoTen:
      pick(row, ["HoTen", "Ho_Ten", "Name", "Ten", "Họ tên", "Ho Va Ten"]) ||
      email,
    permissions: permissionsForRole(role),
  };
}

async function findUserRow(
  emailLc: string
): Promise<{ row: Record<string, string>; sheet: string } | null> {
  const key = emailLc.toLowerCase().trim();
  const hit = userRowCache.get(key);
  if (hit && hit.exp > Date.now()) {
    return { row: hit.row, sheet: hit.sheet };
  }

  // Chuẩn V21: chỉ sheet User (SHEETS.USER). Legacy tên chỉ fallback nếu tab chuẩn lỗi.
  const candidates = [SHEETS.USER, "Users", "USER", "TaiKhoan"];
  // Phân biệt "không có user" (trả null) với "không đọc được Sheets" (ném lỗi): trước đây lỗi Sheets
  // bị nuốt và trả null, khiến route verified trả 401 và giao diện đăng xuất người dùng oan.
  let unavailable: unknown = null;
  for (const name of candidates) {
    try {
      const rows = await readSheetAsObjects(name, {});
      if (!rows.length) continue;
      const row = rows.find(
        (r) => pick(r, ["Email", "email", "E-mail"]).toLowerCase() === key
      );
      if (row) {
        userRowCache.set(key, {
          row,
          sheet: name,
          exp: Date.now() + USER_ROW_TTL_MS,
        });
        return { row, sheet: name };
      }
      // Tab User chuẩn đã đọc được nhưng không có email → không thử tên legacy
      if (name === SHEETS.USER) break;
    } catch (e) {
      console.info(`[Auth] skip sheet ${name}:`, (e as Error)?.message || e);
      if (name === SHEETS.USER) unavailable = e;
    }
  }
  if (unavailable) {
    throw unavailable instanceof Error ? unavailable : new Error(String(unavailable));
  }
  return null;
}

async function loginFromSheet(
  email: string,
  password: string
): Promise<{ user: UserContext | null; reason?: string }> {
  if (!isSheetsConfigured()) {
    return { user: null, reason: "SHEETS_NOT_CONFIGURED" };
  }
  try {
    const found = await findUserRow(email.toLowerCase());
    if (!found) {
      console.info("[Auth] email not on User sheet:", email);
      return { user: null, reason: "USER_NOT_FOUND_ON_SHEET" };
    }
    const { row, sheet } = found;
    const status = checkUserStatus(row);
    if (!status.ok) {
      console.info("[Auth] user blocked", email, status.reason, "sheet=", sheet);
      return { user: null, reason: "USER_INACTIVE" };
    }
    const sheetPass = pick(row, [
      "Password",
      "MatKhau",
      "Mật khẩu",
      "password",
      "Pass",
      "MK",
    ]);
    if (!sheetPass) {
      console.info("[Auth] empty password cell", email);
      return { user: null, reason: "PASSWORD_EMPTY_ON_SHEET" };
    }
    if (!passwordMatches(sheetPass, email, password)) {
      // Không log độ dài mật khẩu / tiền tố hash / độ dài salt: giúp kẻ đọc log dò hash.
      console.info("[Auth] password mismatch", email);
      return { user: null, reason: "PASSWORD_MISMATCH" };
    }
    const user = userFromSheetRow(row);
    if (user) {
      const rbac = await resolvePermissionsFromSheets(user.email, user.role);
      user.role = rbac.role;
      user.roles = rbac.roles;
      user.permissions = rbac.permissions;
      console.info(
        "[Auth] Sheet login OK",
        user.email,
        user.role,
        "from",
        sheet,
        "rbac=",
        rbac.source,
        "perms=",
        user.permissions.length
      );
    }
    return { user };
  } catch (e) {
    console.error("[Auth] User sheet read failed", e);
    return { user: null, reason: "SHEET_READ_ERROR" };
  }
}

function loginFromMock(
  email: string,
  password: string
): UserContext | null {
  const record = MOCK_USERS[email.toLowerCase()];
  if (!record || record.password !== password) return null;
  const role = record.user.role;
  return {
    ...record.user,
    permissions: role === "ADMIN" ? ["*"] : permissionsForRole(role as Role),
  };
}

export type LoginFailReason =
  | "SHEETS_NOT_CONFIGURED"
  | "USER_NOT_FOUND_ON_SHEET"
  | "USER_INACTIVE"
  | "PASSWORD_EMPTY_ON_SHEET"
  | "PASSWORD_MISMATCH"
  | "SHEET_READ_ERROR"
  | "MOCK_MISS";

export async function login(
  email: string,
  password: string
): Promise<{ user: UserContext; token: string } | null> {
  warnAuthConfigOnce();
  const emailLc = String(email).toLowerCase().trim();
  const pass = String(password);

  // 1) Sheet User
  const sheetResult = await loginFromSheet(emailLc, pass);
  let user = sheetResult.user;
  let sv = "0";

  // 2) Fallback mock — chỉ dev / ALLOW_MOCK_LOGIN (P0: chặn production + khi đã có Sheets)
  if (!user) {
    if (allowMockLogin()) {
      user = loginFromMock(emailLc, pass);
      if (user) {
        console.info("[Auth] Mock login OK (dev)", user.email);
        sv = "mock";
      }
    } else if (sheetResult.reason) {
      console.info(
        "[Auth] Login failed",
        emailLc,
        "sheetReason=",
        sheetResult.reason,
        "mockDisabled=1"
      );
    }
    if (!user) {
      console.info(
        "[Auth] Login failed",
        emailLc,
        "sheetReason=",
        sheetResult.reason || "none"
      );
    }
  } else {
    // Lấy fingerprint từ sheet để revoke khi đổi MK
    try {
      const found = await findUserRow(emailLc);
      if (found) {
        const sheetPass = pick(found.row, [
          "Password",
          "MatKhau",
          "Mật khẩu",
          "password",
          "Pass",
          "MK",
        ]);
        sv = passwordFingerprint(sheetPass);
      }
    } catch {
      sv = "0";
    }
  }
  if (!user) return null;

  const exp = Date.now() + TOKEN_TTL_MS;
  const payload: TokenPayload = { user, exp, sv };
  try {
    const token = issueToken(payload);
    return { user, token };
  } catch (e) {
    console.error("[Auth] issueToken failed", e);
    return null;
  }
}

export function logout(_token: string) {
  // Stateless — client xóa token; revoke thật qua sv/status trên Sheet
}

/**
 * Parse token đồng bộ (có kiểm tra HMAC vh2).
 * Lưu ý: KHÔNG đọc Sheet — user bị khóa / đổi MK vẫn pass đến hết TTL
 * nếu route chỉ gọi hàm này. Write/admin phải dùng getCurrentUserVerified.
 */
export function getCurrentUser(token: string | null): UserContext | null {
  const payload = parseTokenPayload(token);
  if (!payload) return null;

  // Production / Sheets: từ chối token mock còn sót
  if (payload.sv === "mock" && !allowMockLogin()) {
    console.info("[Auth] mock token rejected");
    return null;
  }

  const user: UserContext = { ...payload.user };
  const role = user.role;
  if (String(role).toUpperCase() === "ADMIN") {
    user.permissions = ["*"];
  } else if (!user.permissions?.length) {
    user.permissions = permissionsForRole(role);
  }
  return user;
}

const PASSWORD_KEYS = ["Password", "MatKhau", "Mật khẩu", "password", "Pass", "MK"];

/** Dòng User còn hợp lệ với token không (trạng thái + fingerprint mật khẩu)? */
function sessionRowStatus(
  payload: TokenPayload,
  row: Record<string, string>,
  email: string
): "ok" | "revoked" {
  const status = checkUserStatus(row);
  if (!status.ok) {
    console.info("[Auth] session revoked (status)", email, status.reason);
    return "revoked";
  }
  const nowSv = passwordFingerprint(pick(row, PASSWORD_KEYS));
  // Token cũ không có sv → cho qua 1 lần (tương thích), khuyến nghị login lại sau
  if (payload.sv && payload.sv !== "0" && payload.sv !== nowSv) {
    console.info("[Auth] session revoked (password changed)", email);
    return "revoked";
  }
  return "ok";
}

/**
 * Làm mới role / roles / permissions / quản lý / họ tên từ Sheet (User + UserRoles + RolePermissions)
 * thay vì tin vào bản nhúng trong token (hết hạn sau 8 giờ) → đổi quyền có hiệu lực trong khoảng
 * cache (~30–60 giây). Tắt bằng AUTH_REFRESH_ROLES=0. Lỗi → giữ nguyên quyền trong token.
 */
async function refreshUserContext(
  base: UserContext,
  row: Record<string, string>
): Promise<UserContext> {
  if (String(process.env.AUTH_REFRESH_ROLES || "").trim() === "0") return base;
  try {
    const fromRow = userFromSheetRow(row);
    if (!fromRow) return base;
    const rbac = await resolvePermissionsFromSheets(fromRow.email, fromRow.role);
    return {
      ...base,
      hoTen: fromRow.hoTen,
      quanly: fromRow.quanly,
      role: rbac.role,
      roles: rbac.roles,
      permissions: rbac.permissions,
    };
  } catch (e) {
    console.warn("[Auth] refresh roles failed — keep token claims", e);
    return base;
  }
}

export type SessionCheck =
  | { ok: true; user: UserContext; stale?: boolean }
  | { ok: false; code: SessionFailCode };

/**
 * V21.06 Session Manager + chính sách lỗi Sheets (xem session-policy.ts):
 * - User Locked / HoatDong=false → SESSION_REVOKED
 * - Đổi mật khẩu (fingerprint sv đổi) → SESSION_REVOKED
 * - Không đọc được sheet User: write → AUTH_UNAVAILABLE; read → dùng cache ≤ grace hoặc AUTH_UNAVAILABLE
 * Mock token (sv=mock) bỏ qua check Sheet.
 */
export async function verifySession(
  token: string | null,
  mode: SessionMode
): Promise<SessionCheck> {
  const payload = parseTokenPayload(token);
  if (!payload) return { ok: false, code: "AUTH_REQUIRED" };

  const base = getCurrentUser(token);
  if (!base) return { ok: false, code: "SESSION_REVOKED" };

  if (payload.sv === "mock") {
    return allowMockLogin()
      ? { ok: true, user: base }
      : { ok: false, code: "SESSION_REVOKED" };
  }
  if (!isSheetsConfigured()) return { ok: true, user: base };

  const emailLc = base.email.toLowerCase();
  const t0 = Date.now();
  try {
    // User + UserRoles + RolePermissions đọc SONG SONG (trước đây nối tiếp: ~3 lượt đọc lạnh ≈ 2.6s).
    // Khi cache còn nóng, cả ba trả về ngay.
    const refreshRoles = String(process.env.AUTH_REFRESH_ROLES || "").trim() !== "0";
    const [found] = await Promise.all([
      findUserRow(emailLc),
      refreshRoles ? prewarmRbacCaches() : Promise.resolve(),
    ]);
    if (!found) return { ok: false, code: "SESSION_REVOKED" };
    if (sessionRowStatus(payload, found.row, base.email) !== "ok") {
      return { ok: false, code: "SESSION_REVOKED" };
    }
    const user = await refreshUserContext(base, found.row);
    const ms = Date.now() - t0;
    if (ms >= 500) console.warn(`[perf] verifySession chậm ${ms}ms (${mode})`);
    return { ok: true, user };
  } catch (e) {
    const stale = userRowCache.get(emailLc);
    const staleSince = stale ? Date.now() - stale.exp : null;
    const decision = decideOnVerifyError(
      mode,
      staleSince,
      readGraceMs(process.env.AUTH_READ_STALE_GRACE_MS)
    );
    if (decision === "use_stale" && stale) {
      if (sessionRowStatus(payload, stale.row, base.email) !== "ok") {
        return { ok: false, code: "SESSION_REVOKED" };
      }
      console.warn("[Auth] verify sheet error — use stale cache", base.email, mode);
      return { ok: true, user: base, stale: true };
    }
    if (decision === "allow_token") {
      console.warn("[Auth] verify session sheet error — allow token", mode, e);
      return { ok: true, user: base, stale: true };
    }
    console.warn("[Auth] verify session unavailable — deny", mode, base.email, e);
    return { ok: false, code: "AUTH_UNAVAILABLE" };
  }
}

/**
 * Giữ cho các nơi gọi cũ (vd /auth/me): chế độ "legacy" — Sheets lỗi thì dùng cache ≤ 60 giây,
 * không có thì cho qua theo chữ ký token. Route mới dùng requireAuth (auth-guard.ts).
 */
export async function getCurrentUserVerified(
  token: string | null
): Promise<UserContext | null> {
  const r = await verifySession(token, "legacy");
  return r.ok ? r.user : null;
}

type HeaderReq = { headers: { get(name: string): string | null }; method?: string };

/** Authorization: Bearer <token> (neo đầu chuỗi, không phân biệt hoa thường). */
export function getBearerToken(req: HeaderReq): string | null {
  return bearerFromHeader(req.headers.get("authorization"));
}

/** Helper route (legacy): Bearer → user đã verify Sheet (null nếu revoke). */
export async function requireVerifiedUser(req: HeaderReq): Promise<UserContext | null> {
  return getCurrentUserVerified(getBearerToken(req));
}

/** Role ADMIN (case-insensitive) hoặc permission `*`. */
export function isAdminRole(user: UserContext | null | undefined): boolean {
  if (!user) return false;
  const role = String(user.role || "").toUpperCase();
  if (role === "ADMIN") return true;
  return Array.isArray(user.permissions) && user.permissions.includes("*");
}

/**
 * Admin gate chuẩn: verified session + isAdminRole.
 * Dùng cho /admin/*, /debug/*, PATCH users. Chế độ verify suy ra từ method (GET = read, còn lại = write).
 */
export async function requireAdminVerified(
  req: HeaderReq
): Promise<
  | { user: UserContext; error?: undefined }
  | { user?: undefined; error: { code: string; message: string; status: number } }
> {
  const check = await verifySession(getBearerToken(req), modeForMethod(req.method));
  if (!check.ok) {
    const f = sessionFailure(check.code);
    return { error: { code: f.code, message: f.message, status: f.status } };
  }
  if (!isAdminRole(check.user)) {
    return { error: { code: "PERMISSION_DENIED", message: "Chỉ ADMIN", status: 403 } };
  }
  return { user: check.user };
}


/** V21.07 — user có role X trong roles[] (hoặc primary). */
export function userHasRole(user: UserContext, role: string): boolean {
  const want = String(role || "").toUpperCase();
  if (!want) return false;
  if (want === "ADMIN" && isAdminRole(user)) return true;
  const list = (user.roles && user.roles.length
    ? user.roles
    : [user.role]
  ).map((r) => String(r || "").toUpperCase());
  return list.includes(want);
}

export function userHasAnyRole(user: UserContext, roles: string[]): boolean {
  return roles.some((r) => userHasRole(user, r));
}

export function resolveScope(user: UserContext): AccessScope {
  const roles = (user.roles && user.roles.length
    ? user.roles
    : [user.role]
  ).map((r) => r);
  const base = {
    role: user.role,
    roles,
    quanly: user.quanly,
    ownerEmail: user.email,
  };

  // Admin → ALL
  if (isAdminRole(user) || userHasRole(user, "ADMIN")) {
    return { ...base, scopeType: "ALL" };
  }

  // V21 _canAccessOrder_: manager mở mọi đơn
  if (userHasRole(user, "MANAGER")) {
    return { ...base, scopeType: "ALL" };
  }

  const allowOwner = userHasRole(user, "DISPATCHER");
  const allowManagement = userHasRole(user, "PURCHASE");
  const allowOwnCustomer = userHasAnyRole(user, [
    "SALES",
    "VIEWER",
    "ACCOUNTANT",
    "CUSTOMER_ACCOUNTANT",
    "ACCOUNT",
    "KT_KH",
  ]);

  const n =
    (allowOwner ? 1 : 0) +
    (allowManagement ? 1 : 0) +
    (allowOwnCustomer ? 1 : 0);

  if (n >= 2) {
    return {
      ...base,
      scopeType: "UNION",
      allowOwner,
      allowManagement,
      allowOwnCustomer,
    };
  }
  if (allowOwner) {
    return {
      ...base,
      scopeType: "OWNER",
      ownerEmail: user.email,
      allowOwner: true,
    };
  }
  if (allowManagement) {
    return {
      ...base,
      scopeType: "MANAGEMENT",
      quanly: user.quanly,
      allowManagement: true,
    };
  }
  if (allowOwnCustomer) {
    return {
      ...base,
      scopeType: "OWN_CUSTOMER",
      quanly: user.quanly,
      allowOwnCustomer: true,
    };
  }
  // fallback an toàn: MANAGEMENT theo quanly
  return {
    ...base,
    scopeType: "MANAGEMENT",
    quanly: user.quanly,
    allowManagement: true,
  };
}

/**
 * Scope **ghi** (sửa/gửi/thêm xe/plan/real/reset/hủy) — tách khỏi resolveScope (đọc).
 *
 * Rule (B2, 2026-10-22):
 * - DISPATCHER (+ VIEWER): ghi chỉ OWNER (đơn DonHang.User = email).
 *   VIEWER chỉ nới **đọc** theo Quanly — không được sửa/gửi đơn người khác.
 * - DISPATCHER + SALES: UNION OWNER ∪ khách mình quản lý (SALES vẫn ghi giao khách của mình).
 * - DISPATCHER + PURCHASE: UNION OWNER ∪ MANAGEMENT (ghi theo đơn mình + NCC Quanly).
 * - Thuần PURCHASE / SALES / …: giống resolveScope (không có nhánh OWNER).
 * - ADMIN: ALL. MANAGER thuần: write-scope rỗng (chỉ đọc qua resolveScope ALL).
 */
export function resolveWriteScope(user: UserContext): AccessScope {
  const roles = (user.roles && user.roles.length
    ? user.roles
    : [user.role]
  ).map((r) => r);
  const base = {
    role: user.role,
    roles,
    quanly: user.quanly,
    ownerEmail: user.email,
  };

  if (isAdminRole(user) || userHasRole(user, "ADMIN")) {
    return { ...base, scopeType: "ALL" };
  }
  // MANAGER chỉ nới ĐỌC (resolveScope = ALL). Không gán write-scope ALL.

  const allowOwner = userHasRole(user, "DISPATCHER");
  const allowManagement = userHasRole(user, "PURCHASE");
  // SALES / kế toán KH: luôn ghi được theo khách mình quản lý (kể cả khi có thêm DISPATCHER →
  // UNION đơn mình ∪ khách mình). VIEWER chỉ nới ĐỌC — chỉ còn nhánh ghi theo khách khi là VIEWER thuần
  // (không có DISPATCHER); DISPATCHER+VIEWER ghi đúng đơn OWNER.
  const salesLike = userHasAnyRole(user, [
    "SALES",
    "ACCOUNTANT",
    "CUSTOMER_ACCOUNTANT",
    "ACCOUNT",
    "KT_KH",
  ]);
  const allowOwnCustomer =
    salesLike || (!allowOwner && userHasRole(user, "VIEWER"));

  const n =
    (allowOwner ? 1 : 0) +
    (allowManagement ? 1 : 0) +
    (allowOwnCustomer ? 1 : 0);

  if (n >= 2) {
    return {
      ...base,
      scopeType: "UNION",
      allowOwner,
      allowManagement,
      allowOwnCustomer,
    };
  }
  if (allowOwner) {
    return {
      ...base,
      scopeType: "OWNER",
      ownerEmail: user.email,
      allowOwner: true,
    };
  }
  if (allowManagement) {
    return {
      ...base,
      scopeType: "MANAGEMENT",
      quanly: user.quanly,
      allowManagement: true,
    };
  }
  if (allowOwnCustomer) {
    return {
      ...base,
      scopeType: "OWN_CUSTOMER",
      quanly: user.quanly,
      allowOwnCustomer: true,
    };
  }
  // MANAGER thuần / không role ghi: write-scope rỗng (không khớp đơn)
  return {
    ...base,
    scopeType: "OWNER",
    ownerEmail: "__manager_readonly__",
    allowOwner: true,
  };
}

export function hasPermission(user: UserContext, permission: string): boolean {
  if (user.permissions.includes("*")) return true;
  return user.permissions.includes(permission);
}

/** STEP 7 — ném PERMISSION_DENIED nếu thiếu quyền */
export function requirePermission(
  user: UserContext,
  permission: string,
  message?: string
): void {
  if (!hasPermission(user, permission)) {
    throw {
      code: "PERMISSION_DENIED",
      message: message || `Không có quyền ${permission}`,
    };
  }
}

/** Cần ≥1 trong danh sách */
export function requireAnyPermission(
  user: UserContext,
  permissions: string[],
  message?: string
): void {
  if (permissions.some((p) => hasPermission(user, p))) return;
  throw {
    code: "PERMISSION_DENIED",
    message: message || `Không có quyền (${permissions.join(" | ")})`,
  };
}


export function isAdmin(user: UserContext): boolean {
  return isAdminRole(user);
}

/** List users from sheet (Admin) — no passwords */
export async function listUsersFromSheet(): Promise<
  Array<{
    email: string;
    hoTen: string;
    role: string;
    roles: string[];
    quanly: string;
    active: boolean;
    trangThai: string;
    phongBan: string;
    dienThoai: string;
    lastLogin: string;
  }>
> {
  if (!isSheetsConfigured()) return [];
  try {
    const [rows, urRows] = await Promise.all([
      readSheetAsObjects(SHEETS.USER, {}),
      readSheetAsObjects(SHEETS.USER_ROLES, {}).catch(() => []),
    ]);
    // email -> active roles
    const rolesByEmail = new Map<string, string[]>();
    for (const r of urRows) {
      const em = String(r.Email || "").trim().toLowerCase();
      if (!em) continue;
      const active = String(r.HoatDong ?? "true").toLowerCase();
      if (active === "false" || active === "0") continue;
      const rc = normalizeRole(String(r.RoleCode || r.Role || ""));
      if (!rc) continue;
      const list = rolesByEmail.get(em) || [];
      if (!list.includes(rc)) list.push(rc);
      rolesByEmail.set(em, list);
    }
    return rows
      .map((row) => {
        const u = userFromSheetRow(row);
        if (!u) return null;
        const pickLocal = (keys: string[]) => {
          for (const k of keys) {
            if (row[k] !== undefined && row[k] !== "") return String(row[k]);
          }
          return "";
        };
        const roles = rolesByEmail.get(u.email.toLowerCase()) || [u.role];
        return {
          email: u.email,
          hoTen: u.hoTen,
          role: u.role,
          roles,
          quanly: u.quanly,
          active: isActiveUser(row),
          trangThai:
            pickLocal(["TrangThai", "Status", "trangThai"]) ||
            (isActiveUser(row) ? "Approved" : "Locked"),
          phongBan: pickLocal(["PhongBan", "Phong", "Department"]),
          dienThoai: pickLocal(["DienThoai", "Phone", "SDT"]),
          lastLogin: pickLocal(["LastLogin", "lastLogin"]),
        };
      })
      .filter(Boolean) as Array<{
      email: string;
      hoTen: string;
      role: string;
      roles: string[];
      quanly: string;
      active: boolean;
      trangThai: string;
      phongBan: string;
      dienThoai: string;
      lastLogin: string;
    }>;
  } catch (e) {
    console.error("[Auth] listUsersFromSheet", e);
    return [];
  }
}
