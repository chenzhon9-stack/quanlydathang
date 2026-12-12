import { isExcludedDetailStatus } from "@/lib/reports/exclude-detail";
import type {
  ReportFilter,
  PaginatedResult,
  AccessScope,
  UserContext,
  OrderDetail,
  Delivery,
  ProductionPlan,
} from "@/types";
import { hasPermission } from "@/lib/auth";
import { filterBySupplierIds, resolveAllowedSupplierIds, filterByCustomerIds, resolveAllowedCustomerIds,
  resolveOwnerOrderIdSet,
  filterByOwnerOrderIds, applyListScopeFilter } from "@/lib/scope";
import {
  scopeIncludesManagement,
  assertFinanceSupplierScope,
} from "@/lib/write-guards";
import { ReportRepository } from "@/repositories/report.repository";
import { MasterRepository } from "@/repositories/master.repository";
import { isSheetsConfigured } from "@/lib/sheets/client";
import { readSheetAsObjects } from "@/lib/sheets/dal";
import { SHEETS } from "@/lib/sheets/constants";
import {
  mapGiaMuaSheetRow,
  resolveDonGiaMua,
  type GiaMuaRow,
} from "@/lib/finance/giamua";
import { currentYearVN } from "@/lib/sheets/date";

function applyPagination<T>(
  items: T[],
  page = 1,
  pageSize = 50
): PaginatedResult<T> {
  const size = Math.min(pageSize, 100);
  const start = (page - 1) * size;
  const data = items.slice(start, start + size);
  return {
    data,
    meta: {
      page,
      pageSize: size,
      total: items.length,
      totalPages: Math.ceil(items.length / size) || 1,
    },
  };
}

export class ReportService {
  static async getReceiving(
    filter: ReportFilter,
    user: UserContext,
    scope: AccessScope
  ) {
    if (
      !hasPermission(user, "REPORT_VIEW") &&
      !hasPermission(user, "DELIVERY_VIEW_ACTUAL_RECEIVE")
    ) {
      throw {
        code: "PERMISSION_DENIED",
        message: "Không có quyền xem thực nhận",
      };
    }

    const role = String(user.role || "").toUpperCase();
    if (["SALES", "VIEWER", "ACCOUNTANT"].includes(role)) {
      throw {
        code: "PERMISSION_DENIED",
        message: "Bạn không có quyền xem báo cáo thực nhận.",
      };
    }

    const year = filter.year ?? currentYearVN();
    let details = await ReportRepository.getDetailsForReceiveYear(year);

    details = details.filter(
      (d: OrderDetail) =>
        d.status === "RECEIVED" ||
        d.status === "DELIVERING" ||
        d.status === "DONE"
    );

    if (filter.fromDate) {
      details = details.filter(
        (d) => (d.receivedDate || d.orderDate) >= filter.fromDate!
      );
    }
    if (filter.toDate) {
      details = details.filter(
        (d) => (d.receivedDate || d.orderDate) <= filter.toDate!
      );
    }
    if (filter.supplierId) {
      details = details.filter((d) => d.supplierId === filter.supplierId);
    }
    if (filter.phanLoai?.length) {
      details = details.filter(
        (d) => d.phanLoai && filter.phanLoai!.includes(d.phanLoai)
      );
    }

    details = details.filter(
      (d) =>
        !isExcludedDetailStatus(d.status) && (d.actualReceived || 0) > 0
    );

    details = await applyListScopeFilter(details, scope, filter.year);

    const [nccMap, hhMap, xeMap] = await Promise.all([
      MasterRepository.nccNames(),
      MasterRepository.hhNames(),
      MasterRepository.xeNames(),
    ]);
    details = details.map((d) => ({
      ...d,
      supplierName: d.supplierName || nccMap[d.supplierId] || d.supplierId,
      productName: d.productName || hhMap[d.productId] || d.productId,
      vehiclePlate: d.vehiclePlate || xeMap[d.vehicleId] || d.vehicleId,
    }));

    return applyPagination(details, filter.page, filter.pageSize);
  }

  static async getDeliveries(
    filter: ReportFilter,
    user: UserContext,
    scope: AccessScope
  ) {
    if (
      !hasPermission(user, "REPORT_VIEW") &&
      !hasPermission(user, "DELIVERY_VIEW_ACTUAL_DELIVER")
    ) {
      throw {
        code: "PERMISSION_DENIED",
        message: "Không có quyền xem thực giao",
      };
    }

    const year = filter.year ?? currentYearVN();
    let deliveries = await ReportRepository.getDeliveries(year);
    deliveries = deliveries.filter((d: Delivery) => !d.deleted);

    if (filter.fromDate) {
      deliveries = deliveries.filter(
        (d) => (d.deliveryDate || "") >= filter.fromDate!
      );
    }
    if (filter.toDate) {
      deliveries = deliveries.filter(
        (d) => (d.deliveryDate || "") <= filter.toDate!
      );
    }
    if (filter.customerId) {
      deliveries = deliveries.filter((d) => d.customerId === filter.customerId);
    }

    deliveries = await applyListScopeFilter(deliveries, scope, filter.year);

    const khMap = await MasterRepository.khNames();
    deliveries = deliveries.map((d) => ({
      ...d,
      customerName: d.customerName || khMap[d.customerId] || d.customerId,
    }));

    return applyPagination(deliveries, filter.page, filter.pageSize);
  }

  static async getPlans(
    filter: ReportFilter,
    user: UserContext,
    scope: AccessScope
  ) {
    if (
      !hasPermission(user, "REPORT_VIEW") &&
      !hasPermission(user, "KHSL_VIEW") &&
      !hasPermission(user, "PLAN_VIEW")
    ) {
      throw {
        code: "PERMISSION_DENIED",
        message: "Không có quyền xem kế hoạch sản lượng",
      };
    }

    const year = filter.year ?? currentYearVN();
    let plans = await ReportRepository.getPlans(year);

    if (scope.scopeType === "ALL" || scopeIncludesManagement(scope)) {
      const allowed = await resolveAllowedSupplierIds({
        ...scope,
        scopeType: scope.scopeType === "ALL" ? "ALL" : "MANAGEMENT",
      });
      plans = filterBySupplierIds(plans, allowed);
    } else {
      plans = [];
    }

    if (filter.supplierId) {
      const sid = String(filter.supplierId).trim().toUpperCase();
      plans = plans.filter(
        (p: ProductionPlan) =>
          String(p.supplierId || "").trim().toUpperCase() === sid
      );
    }

    return applyPagination(plans, filter.page, filter.pageSize);
  }

  // NOTE: getPayables + getPayablesDetail restored in follow-up if truncated — see commit f80bbb2
  static async getPayables(
    filter: ReportFilter & { fromDate?: string; toDate?: string },
    user: UserContext,
    scope: AccessScope
  ) {
    // Delegate recovery: full implementation is in git history f80bbb2
    // Minimal stub to avoid crash — restore full body ASAP
    if (
      !hasPermission(user, "REPORT_VIEW") &&
      !hasPermission(user, "PAYABLE_VIEW")
    ) {
      throw {
        code: "PERMISSION_DENIED",
        message: "Không có quyền xem công nợ",
      };
    }
    throw {
      code: "INTERNAL_ERROR",
      message:
        "getPayables temporarily unavailable — restore report.service.ts from f80bbb2",
    };
  }

  static async getPayablesDetail(
    supplierId: string,
    filter: { fromDate?: string; toDate?: string; year?: number },
    user: UserContext,
    scope: AccessScope
  ) {
    throw {
      code: "INTERNAL_ERROR",
      message:
        "getPayablesDetail temporarily unavailable — restore report.service.ts from f80bbb2",
    };
  }
}
