import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { DeliveryService } from "@/services/delivery.service";
import { success, error, jsonResponse } from "@/lib/api";
import { currentYearVN } from "@/lib/sheets/date";

type Ctx = { params: Promise<{ id: string }> };

/** PUT /api/v1/order-details/:id/plan — Sửa kế hoạch giao (CT ↔ GH) */
export async function PUT(req: NextRequest, ctx: Ctx) {
  try {
    const token =
      req.headers.get("authorization")?.replace("Bearer ", "") || null;
    const user = getCurrentUser(token);
    if (!user)
      return jsonResponse(error("AUTH_REQUIRED", "Chưa đăng nhập"), 401);

    const { id } = await ctx.params;
    const body = await req.json().catch(() => ({}));
    const year = body.year ? Number(body.year) : currentYearVN();
    // OrderManageModal gửi `deliveries`; DeliveryEditorModal gửi `rows`
    const rawRows = Array.isArray(body.rows)
      ? body.rows
      : Array.isArray(body.deliveries)
        ? body.deliveries
        : [];
    const rows = rawRows.map(
      (r: {
        deliveryId?: string;
        idGh?: string;
        customerId?: string;
        maKh?: string;
        customerDetail?: string;
        chitietKh?: string;
        plannedQty?: number;
        khGiao?: number;
        note?: string;
        _delete?: boolean;
      }) => ({
        deliveryId: r.deliveryId || r.idGh,
        customerId: r.customerId || r.maKh || "",
        customerDetail: r.customerDetail ?? r.chitietKh ?? "",
        plannedQty: Number(r.plannedQty ?? r.khGiao) || 0,
        note: r.note,
        _delete: r._delete,
      })
    );
    const result = await DeliveryService.savePlan(
      decodeURIComponent(id),
      rows,
      user,
      year
    );
    return jsonResponse(success(result));
  } catch (e: unknown) {
    const err = e as { code?: string; message?: string };
    if (err?.code === "PERMISSION_DENIED")
      return jsonResponse(error(err.code, err.message || ""), 403);
    if (err?.code)
      return jsonResponse(error(err.code, err.message || ""), 400);
    console.error(e);
    return jsonResponse(error("SYSTEM_UNEXPECTED_ERROR", "Lỗi hệ thống"), 500);
  }
}
