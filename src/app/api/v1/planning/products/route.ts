import { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth-guard";

import { PlanningService } from "@/services/planning.service";
import { success, error, jsonResponse } from "@/lib/api";

/** GET /api/v1/planning/products?supplierId= */
export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    if (auth.response) return auth.response;
    const user = auth.user;
    const supplierId = req.nextUrl.searchParams.get("supplierId") || "";
    if (!supplierId)
      return jsonResponse(error("VALIDATION_ERROR", "Thiếu supplierId"), 400);
    const items = await PlanningService.productsForSupplier(supplierId, user);
    return jsonResponse(success({ items }));
  } catch (e) {
    console.error(e);
    return jsonResponse(error("SYSTEM_UNEXPECTED_ERROR", "Lỗi"), 500);
  }
}
