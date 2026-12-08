/**
 * In-memory cache đọc sheet (path nóng CT/GH/DH).
 * - Key: year|sheetName
 * - TTL mặc định 45s (SHEET_CACHE_TTL_MS)
 * - Invalidate sau mọi append/update
 *
 * Lưu ý serverless: cache theo instance Vercel (warm), không shared giữa instance.
 * Vẫn giảm mạnh quota Sheets khi user lướt tab / reload liên tiếp.
 */

import { resolveSheetYear } from "./client";
import { cacheTtlFor, pickStale, staleMaxMs } from "./read-policy";

type CacheEntry = {
  at: number;
  rows: Record<string, string>[];
};

const store = new Map<string, CacheEntry>();

/**
 * TTL theo sheet (xem read-policy.ts): giao dịch 45s (SHEET_CACHE_TTL_MS), danh mục 5 phút
 * (SHEET_CACHE_MASTER_TTL_MS). Quan trọng: Number("") === 0 → trước đây tắt cache nhầm khi env chưa set.
 */
function ttlMs(sheetName: string): number {
  return cacheTtlFor(sheetName, process.env);
}

/**
 * Tăng sau mỗi lần invalidate. Lượt đọc bắt đầu TRƯỚC lần ghi (epoch cũ) không được ghi đè cache
 * bằng dữ liệu cũ, và lượt đọc mới không được nhập chung lượt đọc cũ (xem dal.ts).
 */
let epoch = 0;
export function getCacheEpoch(): number {
  return epoch;
}

export function sheetCacheKey(sheetName: string, year?: number): string {
  // undefined và năm hiện tại cùng 1 khóa (tránh cache đôi)
  return `${resolveSheetYear(year)}|${sheetName}`;
}

export function getSheetCache(
  sheetName: string,
  year?: number
): Record<string, string>[] | null {
  const key = sheetCacheKey(sheetName, year);
  const hit = store.get(key);
  if (!hit) return null;
  const ttl = ttlMs(sheetName);
  if (ttl === 0) return null;
  if (Date.now() - hit.at > ttl) {
    // Quá TTL: không trả như dữ liệu tươi. Giữ lại cho stale-if-error cho đến staleMax.
    if (Date.now() - hit.at > Math.max(staleMaxMs(process.env), ttl)) store.delete(key);
    return null;
  }
  return hit.rows;
}

/**
 * Bản cache CŨ (quá TTL nhưng còn trong SHEET_STALE_MAX_MS, mặc định 10 phút) — CHỈ gọi khi đọc
 * Sheets thất bại (vd. 429 hạn mức). Sau mỗi lần ghi (invalidateSheetCache) bản cũ bị xóa nên
 * không bao giờ trả dữ liệu trước-khi-ghi.
 */
export function getStaleSheetCache(
  sheetName: string,
  year?: number
): { rows: Record<string, string>[]; ageMs: number } | null {
  const hit = store.get(sheetCacheKey(sheetName, year));
  return pickStale(hit, Date.now(), ttlMs(sheetName), staleMaxMs(process.env));
}

export function setSheetCache(
  sheetName: string,
  rows: Record<string, string>[],
  year?: number
): void {
  const ttl = ttlMs(sheetName);
  if (ttl === 0) return;
  store.set(sheetCacheKey(sheetName, year), {
    at: Date.now(),
    rows,
  });
}

/** Xóa cache 1 hoặc nhiều sheet (sau ghi). year omit → xóa mọi year của sheet đó. */
export function invalidateSheetCache(
  sheetNames?: string | string[],
  year?: number
): void {
  epoch++;
  if (!sheetNames) {
    store.clear();
    return;
  }
  const names = Array.isArray(sheetNames) ? sheetNames : [sheetNames];
  if (year !== undefined) {
    for (const n of names) store.delete(sheetCacheKey(n, year));
    return;
  }
  for (const key of [...store.keys()]) {
    for (const n of names) {
      if (key.endsWith(`|${n}`)) store.delete(key);
    }
  }
}

export function sheetCacheStats(): { size: number; keys: string[] } {
  return { size: store.size, keys: [...store.keys()] };
}
