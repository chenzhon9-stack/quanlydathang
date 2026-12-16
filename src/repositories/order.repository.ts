import { SheetsReadError } from "@/lib/sheets/read-error";
import { isSheetsConfigured } from "@/lib/sheets/client";
import { mapRowsMemo } from "@/lib/sheets/map-memo";
import { readSheetAsObjects } from "@/lib/sheets/dal";
import { SHEETS } from "@/lib/sheets/constants";
import { yearOfDate, currentYearVN } from "@/lib/sheets/date";
import { detailInYearView } from "@/lib/sheets/year-view";
import { mapDetailRow, mapOrderRow } from "@/mappers/sheet.mapper";
import { getOrdersByYear } from "@/mocks/data";
import type { Order } from "@/types";

function applyFilters(
  rows: Order[],
  filter: {
    fromDate?: string;
    toDate?: string;
    status?: string;
    supplierId?: string;
  }
): Order[] {
  let out = rows;
  if (filter.fromDate) out = out.filter((o) => o.orderDate >= filter.fromDate!);
  if (filter.toDate) out = out.filter((o) => o.orderDate <= filter.toDate!);
  if (filter.status && filter.status !== "ALL")
    out = out.filter((o) => o.status === filter.status);
  if (filter.supplierId)
    out = out.filter((o) => o.supplierId === filter.supplierId);
  // Ngày đặt DESC → Mã đơn ASC
  return out.sort((a, b) => {
    const d = (b.orderDate || "").localeCompare(a.orderDate || "");
    if (d !== 0) return d;
    return (a.orderId || "").localeCompare(b.orderId || "");
  });
}

export class OrderRepository {
  static async findMany(filter: {
    year?: number;
    fromDate?: string;
    toDate?: string;
    status?: string;
    supplierId?: string;
  }): Promise<Order[]> {
    const year = filter.year ?? currentYearVN();

    if (!isSheetsConfigured()) {
      // Production thiếu cấu hình → [] (không mock như dữ liệu thật)
      if (process.env.NODE_ENV === "production") {
        console.error(
          "[OrderRepository] Production thiếu cấu hình Sheets — trả []"
        );
        return [];
      }
      console.info("[OrderRepository] Sheets not configured → mock (dev)");
      return applyFilters(getOrdersByYear(year), filter);
    }

    try {
      const rows = await readSheetAsObjects(SHEETS.DH, { year });
      console.info(
        `[OrderRepository] raw rows=${rows.length} keys0=${
          rows[0] ? Object.keys(rows[0]).slice(0, 8).join("|") : "empty"
        }`
      );

      let orders = mapRowsMemo(rows, mapOrderRow, (o) => !!o.orderId);
      console.info(
        `[OrderRepository] after map MaDon=${orders.length} sample=${
          orders[0]?.orderId || "-"
        } date0=${orders[0]?.orderDate || "-"}`
      );

      // Chỉ giữ đơn đúng năm. y === null (parse lỗi) → loại, không nhét mọi năm.
      // Production: KHÔNG fallback "return all" khi match=0 (tránh lộ kỳ + che bug ngày).
      // Ngoại lệ: đơn đặt năm trước nhưng còn nhận/giao trong năm này (đơn trải qua năm).
      const crossYearIds = await this.crossYearOrderIds(orders, year);
      const byYear = orders.filter((o) => {
        const y = yearOfDate(o.orderDate);
        if (y === year) return true;
        return (
          y !== null &&
          y < year &&
          crossYearIds.has(String(o.orderId || "").trim().toUpperCase())
        );
      });

      if (byYear.length === 0 && orders.length > 0) {
        console.warn(
          `[OrderRepository] year=${year} match=0 but total=${orders.length} — trả [] (không return all; kiểm tra format NgayDatHang)`
        );
      }

      console.info(
        `[OrderRepository] ${SHEETS.DH} year=${year} → ${byYear.length}`
      );
      return applyFilters(byYear, filter);
    } catch (e) {
      console.error("[OrderRepository] DonHang lỗi đọc — ném lỗi, KHÔNG dùng mock/rỗng", e);
      // Sheets đã cấu hình: không bao giờ trả dữ liệu giả hoặc rỗng như thể là thật.
      throw new SheetsReadError("DonHang", e);
    }
  }

  /**
   * MaDon của đơn đặt trước `year` nhưng có dòng CT còn việc trong `year`
   * (nhận trong năm hoặc còn dở dang từ năm liền trước). Lỗi đọc CT → rỗng
   * (giữ hành vi cũ: chỉ đơn đặt đúng năm).
   */
  private static async crossYearOrderIds(
    orders: Order[],
    year: number
  ): Promise<Set<string>> {
    const out = new Set<string>();
    const hasEarlier = orders.some((o) => {
      const y = yearOfDate(o.orderDate);
      return y !== null && y < year;
    });
    if (!hasEarlier) return out;
    try {
      const ctRows = await readSheetAsObjects(SHEETS.CT, { year });
      for (const d of mapRowsMemo(ctRows, mapDetailRow)) {
        if (!d.orderId || !d.detailId) continue;
        if (!detailInYearView(d, year)) continue;
        out.add(String(d.orderId).trim().toUpperCase());
      }
    } catch (e) {
      console.error("[OrderRepository] cross-year CT load failed", e);
    }
    return out;
  }

  /**
   * Tìm đơn theo mã trong file của `year`, KHÔNG lọc theo năm ngày đặt:
   * mã đơn là duy nhất, và đơn đặt năm trước vẫn phải sửa/nhận/giao được
   * khi người dùng đang ở năm mới.
   */
  static async findById(maDon: string, year?: number): Promise<Order | null> {
    const id = maDon.trim();
    if (!id) return null;
    const y = year ?? currentYearVN();
    let list: Order[];
    if (!isSheetsConfigured()) {
      list = await this.findMany({ year: y });
    } else {
      try {
        const rows = await readSheetAsObjects(SHEETS.DH, { year: y });
        list = mapRowsMemo(rows, mapOrderRow, (o) => !!o.orderId);
      } catch (e) {
        console.error("[OrderRepository] findById DonHang failed", e);
        return null;
      }
    }
    return (
      list.find((o) => o.orderId === id) ||
      list.find((o) => o.orderId.toLowerCase() === id.toLowerCase()) ||
      null
    );
  }
}
