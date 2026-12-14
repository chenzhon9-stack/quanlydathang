import { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { resolveScope } from "@/lib/auth";
import { UnfinishedVehiclesReport } from "@/services/report-unfinished-vehicles.service";
import { success, error, jsonResponse } from "@/lib/api";

/**
 * GET /api/v1/reports/unfinished-vehicles
 * Báo cáo xe chưa giao hết hàng — lọc theo NgayDatHang.
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    if (auth.response) return auth.response;
    const user = auth.user;

    const { searchParams } = new URL(req.url);
    const filter = {
      fromDate: searchParams.get("fromDate") || undefined,
      toDate: searchParams.get("toDate") || undefined,
      supplierId: searchParams.get("supplierId") || undefined,
      q: searchParams.get("q") || undefined,
      transportTypeId: searchParams.get("transportTypeId") || undefined,
      sortBy: searchParams.get("sortBy") || undefined,
      sortDir: searchParams.get("sortDir") || undefined,
      page: searchParams.get("page") ? Number(searchParams.get("page")) : 1,
      pageSize: searchParams.get("pageSize")
        ? Number(searchParams.get("pageSize"))
        : 50,
    };

    const scope = resolveScope(user);
    const result = await UnfinishedVehiclesReport.run(
      filter,
      user,
      scope
    );
    return jsonResponse(success(result.data, result.meta));
  } catch (e: unknown) {
    const err = e as { code?: string; message?: string };
    if (err?.code === "PERMISSION_DENIED")
      return jsonResponse(error(err.code, err.message || ""), 403);
    if (err?.code)
      return jsonResponse(error(err.code, err.message || ""), 400);
    console.error("[unfinished-vehicles]", e);
    return jsonResponse(error("INTERNAL_ERROR", "Lỗi hệ thống"), 500);
  }
}
