/** Lọc giao hàng theo mã đơn (MaDon) — hàm thuần để test. Rỗng/undefined → không lọc. */
export function filterRowsByOrderId<T extends { orderId?: string | null }>(
  rows: T[],
  orderId?: string | null
): T[] {
  const want = String(orderId ?? "").trim().toLowerCase();
  if (!want) return rows;
  return rows.filter((d) => String(d.orderId ?? "").trim().toLowerCase() === want);
}
