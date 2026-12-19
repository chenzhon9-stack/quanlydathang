import { isExcludedDetailStatus } from "@/lib/reports/exclude-detail";
import type { ReportFilter, AccessScope, UserContext } from "@/types";
import { hasPermission } from "@/lib/auth";
import { applyListScopeFilter } from "@/lib/scope";
import { ReportRepository } from "@/repositories/report.repository";
import { MasterRepository } from "@/repositories/master.repository";
import { matchSearchVn } from "@/lib/vn-search";
import { currentYearVN } from "@/lib/sheets/date";
import { transportSub } from "@/lib/transport-sub";

/**
 * Báo cáo xe chưa giao hết hàng
 * - Lọc CT theo NgayDatHang (orderDate)
 * - Chỉ RECEIVED | DELIVERING, loại Hủy/Xóa
 * - remaining = SoLuong − Σ ThucGiao (!Deleted) > 0
 * - GH gom full theo detailId (có thể cross-year)
 */
export class UnfinishedVehiclesReport {
  static async run(
    filter: ReportFilter & {
      fromDate?: string;
      toDate?: string;
      q?: string;
      /** Lọc theo Hình thức vận tải (MaHTVT; "__NONE__" = chưa có) */
      transportTypeId?: string;
      sortBy?: string;
      sortDir?: string;
    },
    user: UserContext,
    scope: AccessScope
  ) {
    if (
      !hasPermission(user, "REPORT_VIEW") &&
      !hasPermission(user, "*")
    ) {
      throw {
        code: "PERMISSION_DENIED",
        message: "Không có quyền xem báo cáo xe chưa giao hết",
      };
    }

    const from = (filter.fromDate || "").slice(0, 10);
    const to = (filter.toDate || "").slice(0, 10);
    if (!from || !to) {
      throw {
        code: "VALIDATION_ERROR",
        message: "Vui lòng chọn Từ ngày và Đến ngày (theo ngày đặt hàng).",
      };
    }
    if (to < from) {
      throw {
        code: "VALIDATION_ERROR",
        message: "Đến ngày phải ≥ Từ ngày.",
      };
    }

    const yearsCT = ReportRepository.yearsForDateRange(from, to);
    const yearHint = yearsCT[0] ?? currentYearVN();

    let details = await ReportRepository.getDetailsForYears(yearsCT);

    details = details.filter((d) => {
      if (isExcludedDetailStatus(d.status)) return false;
      if (d.status !== "RECEIVED" && d.status !== "DELIVERING") return false;
      const od = (d.orderDate || "").slice(0, 10);
      if (!od || od < from || od > to) return false;
      return (Number(d.quantity) || 0) > 0;
    });

    details = await applyListScopeFilter(details, scope, yearHint);

    if (filter.supplierId) {
      const sid = String(filter.supplierId).trim().toUpperCase();
      details = details.filter(
        (d) => String(d.supplierId || "").trim().toUpperCase() === sid
      );
    }

    if (details.length === 0) {
      return {
        data: [],
        meta: {
          page: filter.page ?? 1,
          pageSize: Math.min(filter.pageSize ?? 50, 100),
          total: 0,
          totalPages: 1,
          fromDate: from,
          toDate: to,
          yearsCT,
          yearsGH: [] as number[],
          transportTypes: [] as { id: string; label: string }[],
          summaryByVehicle: [] as {
            vehiclePlate: string;
            remaining: number;
            count: number;
          }[],
          totalRemaining: 0,
        },
      };
    }

    const candidateIds = new Set(
      details.map((d) => String(d.detailId || "").trim()).filter(Boolean)
    );

    const yearsGH = [
      ...new Set([...yearsCT, currentYearVN()].filter((y) => y > 1900)),
    ].sort();
    const ghChunks = await Promise.all(
      yearsGH.map((y) => ReportRepository.getDeliveries(y))
    );

    const sumByCt = new Map<string, number>();
    const seenGh = new Set<string>();
    for (const g of ghChunks.flat()) {
      if (g.deleted) continue;
      const gid = String(g.deliveryId || "").trim();
      if (gid) {
        if (seenGh.has(gid)) continue;
        seenGh.add(gid);
      }
      const id = String(g.detailId || "").trim();
      if (!id || !candidateIds.has(id)) continue;
      const qty = Number(g.actualQty) || 0;
      if (qty === 0) continue;
      sumByCt.set(id, (sumByCt.get(id) || 0) + qty);
    }

    type Row = {
      detailId: string;
      orderId: string;
      orderDate: string;
      supplierId: string;
      supplierName: string;
      vehicleId: string;
      vehiclePlate: string;
      productId: string;
      productName: string;
      transportTypeId: string;
      transportType: string;
      quantity: number;
      delivered: number;
      remaining: number;
      status: string;
      statusLabel: string;
      /** Dữ liệu cho modal Giao hàng (cùng nguồn tab Giao hàng) */
      actualReceived: number;
      receivedDate: string;
      isDuyenHa: boolean;
      tyleChiahet: number;
      canWrite?: boolean;
    };

    const statusLabel = (s: string) => {
      if (s === "RECEIVED") return "Đã nhận";
      if (s === "DELIVERING") return "Đang giao";
      return s;
    };

    let rows: Row[] = [];
    for (const d of details) {
      const id = String(d.detailId || "").trim();
      const qty = Number(d.quantity) || 0;
      const delivered = sumByCt.get(id) || 0;
      const remaining = Math.round((qty - delivered) * 1000) / 1000;
      if (remaining <= 0) continue;
      rows.push({
        detailId: id,
        orderId: d.orderId || "",
        orderDate: (d.orderDate || "").slice(0, 10),
        supplierId: d.supplierId || "",
        supplierName: "",
        vehicleId: d.vehicleId || "",
        vehiclePlate: "",
        productId: d.productId || "",
        productName: "",
        transportTypeId: String(d.transportTypeId || "").trim(),
        transportType: "",
        quantity: qty,
        delivered: Math.round(delivered * 1000) / 1000,
        remaining,
        status: d.status || "",
        statusLabel: statusLabel(String(d.status || "")),
        actualReceived: Number(d.actualReceived) || 0,
        receivedDate: String(d.receivedDate || "").slice(0, 10),
        isDuyenHa: !!d.isDuyenHa,
        tyleChiahet: Number((d as { tyleChiahet?: number }).tyleChiahet) || 0,
      });
    }

    const [nccMap, hhMap, xeMap, htvtMap] = await Promise.all([
      MasterRepository.nccNames(),
      MasterRepository.hhNames(),
      MasterRepository.xeNames(),
      MasterRepository.htvtNames().catch(() => ({} as Record<string, string>)),
    ]);
    rows = rows.map((r) => ({
      ...r,
      supplierName: nccMap[r.supplierId] || r.supplierId,
      productName: hhMap[r.productId] || r.productId,
      vehiclePlate: xeMap[r.vehicleId] || r.vehicleId,
      transportType: transportSub({
        transportTypeId: r.transportTypeId,
        transportTypeName: htvtMap[r.transportTypeId] || r.transportTypeId,
      }),
    }));

    // Danh sách lựa chọn lọc (trước khi lọc HTVT / tìm kiếm)
    const htvtOptions = Array.from(
      rows
        .reduce((m, r) => {
          const id = r.transportTypeId || "__NONE__";
          if (!m.has(id)) m.set(id, r.transportType || "(Chưa có)");
          return m;
        }, new Map<string, string>())
        .entries()
    )
      .map(([id, label]) => ({ id, label }))
      .sort((a, b) => a.label.localeCompare(b.label, "vi"));

    if (filter.transportTypeId) {
      const want = String(filter.transportTypeId).trim();
      rows = rows.filter(
        (r) => (r.transportTypeId || "__NONE__") === want
      );
    }

    if (filter.q && String(filter.q).trim()) {
      const q = String(filter.q);
      rows = rows.filter((r) =>
        matchSearchVn(
          [
            r.orderId,
            r.vehiclePlate,
            r.vehicleId,
            r.transportType,
            r.productName,
            r.productId,
            r.supplierName,
            r.supplierId,
          ].join(" "),
          q
        )
      );
    }

    // Sắp xếp phía server (trước khi phân trang) — mặc định: ngày đặt mới → cũ
    const SORT_KEYS = [
      "orderDate",
      "vehiclePlate",
      "transportType",
      "productName",
      "quantity",
      "delivered",
      "remaining",
      "statusLabel",
    ] as const;
    type SortKey = (typeof SORT_KEYS)[number];
    const sortBy = SORT_KEYS.find((k) => k === filter.sortBy) as
      | SortKey
      | undefined;
    const dir = filter.sortDir === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      if (sortBy) {
        const av = a[sortBy];
        const bv = b[sortBy];
        const c =
          typeof av === "number" && typeof bv === "number"
            ? av - bv
            : String(av ?? "").localeCompare(String(bv ?? ""), "vi", {
                numeric: true,
                sensitivity: "base",
              });
        if (c !== 0) return c * dir;
      }
      const dcmp = (b.orderDate || "").localeCompare(a.orderDate || "");
      if (dcmp !== 0) return dcmp;
      const o = a.orderId.localeCompare(b.orderId);
      if (o !== 0) return o;
      return a.vehiclePlate.localeCompare(b.vehiclePlate);
    });

    const byXe = new Map<
      string,
      { vehiclePlate: string; remaining: number; count: number }
    >();
    for (const r of rows) {
      const key = r.vehiclePlate || r.vehicleId || "—";
      const cur = byXe.get(key) || {
        vehiclePlate: key,
        remaining: 0,
        count: 0,
      };
      cur.remaining += r.remaining;
      cur.count += 1;
      byXe.set(key, cur);
    }
    const summaryByVehicle = Array.from(byXe.values())
      .map((x) => ({
        ...x,
        remaining: Math.round(x.remaining * 1000) / 1000,
      }))
      .sort((a, b) => b.remaining - a.remaining);

    const page = Math.max(1, filter.page ?? 1);
    const pageSize = Math.min(Math.max(1, filter.pageSize ?? 50), 100);
    const total = rows.length;
    const start = (page - 1) * pageSize;
    let data = rows.slice(start, start + pageSize);

    // canWrite theo write-scope đơn cha (giống listDetails/listDeliveries) — khóa nút Giao khi không có quyền ghi
    try {
      const { resolveWritableOrderIdSet, orderIdWritable } = await import(
        "@/lib/order-write-flags"
      );
      const yrs = [
        ...new Set(
          data.map((r) => Number((r.orderDate || "").slice(0, 4)) || yearHint)
        ),
      ];
      const sets = await Promise.all(
        yrs.map((y) => resolveWritableOrderIdSet(user, y))
      );
      data = data.map((r) => {
        const y = Number((r.orderDate || "").slice(0, 4)) || yearHint;
        const set = sets[yrs.indexOf(y)];
        return { ...r, canWrite: orderIdWritable(r.orderId, set) };
      });
    } catch (e) {
      console.error("[unfinished-vehicles] canWrite", e);
      data = data.map((r) => ({ ...r, canWrite: false }));
    }

    return {
      data,
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize) || 1,
        fromDate: from,
        toDate: to,
        yearsCT,
        yearsGH,
        transportTypes: htvtOptions,
        summaryByVehicle,
        totalRemaining:
          Math.round(rows.reduce((s, r) => s + r.remaining, 0) * 1000) / 1000,
      },
    };
  }
}
