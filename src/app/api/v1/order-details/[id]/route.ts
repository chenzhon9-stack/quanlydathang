import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { DetailService } from "@/services/detail.service";
import { success, error, jsonResponse } from "@/lib/api";
import { currentYearVN } from "@/lib/sheets/date";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/v1/order-details/:id — Sửa xe / HTVT / ĐVT / hàng / KV / ghi chú (parity V21 updateDetailEdit) */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  try {
    const token =
      req.headers.get("authorization")?.replace("Bearer ", "") || null;
    const user = getCurrentUser(token);
    if (!user)
      return jsonResponse(error("AUTH_REQUIRED", "Chưa đăng nhập"), 401);

    const { id } = await ctx.params;
    const body = await req.json().catch(() => ({}));
    const year = body.year ? Number(body.year) : currentYearVN();
    const result = await DetailService.updateDetail(
      decodeURIComponent(id),
      {
        vehicleId: body.vehicleId ?? body.maXe,
        productId: body.productId ?? body.maHH,
        regionId: body.regionId ?? body.khuvuc ?? body.Makv,
        note: body.note ?? body.ghiChu,
        transportTypeId: body.transportTypeId ?? body.maHTVT,
        transportTypeName: body.transportTypeName ?? body.tenHTVT,
        carrierId: body.carrierId ?? body.maDVT,
      },
      user,
      year
    );
    return jsonResponse(success(result));
  } catch (e: unknown) {
    const err = e as { code?: string; message?: string };
    if (err?.code === "PERMISSION_DENIED")
      return jsonResponse(error(err.code, err.message || ""), 403);
    if (err?.code === "NOT_FOUND")
      return jsonResponse(error(err.code, err.message || ""), 404);
    if (err?.code)
      return jsonResponse(error(err.code, err.message || ""), 400);
    console.error(e);
    return jsonResponse(error("SYSTEM_UNEXPECTED_ERROR", "Lỗi hệ thống"), 500);
  }
}
