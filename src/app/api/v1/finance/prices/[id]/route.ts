import { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth-guard";

import { FinanceService } from "@/services/finance.service";
import { success, error, jsonResponse } from "@/lib/api";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH — cập nhật theo ID_Gia hoặc body đầy đủ upsert */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  try {
    const auth = await requireAuth(req);
    if (auth.response) return auth.response;
    const user = auth.user;
    const { id } = await ctx.params;
    const body = await req.json().catch(() => ({}));
    const result = await FinanceService.upsertPrice(
      { ...body, idGia: decodeURIComponent(id) },
      user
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

/** DELETE — ngưng hiệu lực (HoatDong=false) */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  try {
    const auth = await requireAuth(req);
    if (auth.response) return auth.response;
    const user = auth.user;
    const { id } = await ctx.params;
    const result = await FinanceService.deactivatePrice(
      decodeURIComponent(id),
      user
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
