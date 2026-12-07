/**
 * GET/ghi JSON an toàn cho màn hình client dùng fetch thô.
 * Không bao giờ ném lỗi: luôn trả `{ok:true,...}` hoặc `{ok:false, failure}`.
 * - bọc res.json() trong try/catch (HTML 502/504 không làm vỡ màn hình);
 * - phân biệt 503/mất mạng (thử lại được) với 401/403/lỗi khác;
 * - 401 dùng đúng quy tắc đăng xuất của api-client (chỉ khi mã là SESSION_REVOKED,
 *   AUTH_REQUIRED, AUTH_INVALID, TOKEN_EXPIRED); 503 KHÔNG đăng xuất.
 */
import { handleAuthFailure } from "./api-client";
import { classifyFailure, type FetchFailure } from "./fetch-classify";

export type { FetchFailure } from "./fetch-classify";

export type FetchJsonResult<T = unknown> =
  | { ok: true; status: number; data: T; json: { success: true; data: T } & Record<string, unknown> }
  | { ok: false; failure: FetchFailure };

export async function fetchJson<T = unknown>(
  url: string,
  init: RequestInit = {}
): Promise<FetchJsonResult<T>> {
  const token =
    typeof localStorage !== "undefined" ? localStorage.getItem("token") : null;
  const headers: Record<string, string> = {
    ...((init.headers as Record<string, string> | undefined) || {}),
  };
  if (token && !headers.Authorization) headers.Authorization = `Bearer ${token}`;

  let status = 0;
  let body: unknown = undefined;
  try {
    const res = await fetch(url, { ...init, headers });
    status = res.status;
    try {
      body = await res.json();
    } catch {
      body = undefined;
    }
  } catch {
    return { ok: false, failure: classifyFailure(0, undefined)! };
  }

  const failure = classifyFailure(status, body);
  if (failure) {
    if (failure.kind === "auth") {
      handleAuthFailure(
        { status },
        (body as { error?: { code?: string; message?: string } }) || {}
      );
    }
    return { ok: false, failure };
  }
  const json = body as { success: true; data: T } & Record<string, unknown>;
  return { ok: true, status, data: json.data, json };
}
