import { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { listUsersFromSheet } from "@/lib/auth";
import { MOCK_USERS } from "@/mocks/data";
import { success, error, jsonResponse } from "@/lib/api";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    if (auth.response) return auth.response;
    const user = auth.user;
    if (user.role !== "ADMIN" && !user.permissions.includes("*")) {
      return jsonResponse(error("PERMISSION_DENIED", "Chỉ ADMIN"), 403);
    }

    const fromSheet = await listUsersFromSheet();
    if (fromSheet.length > 0) {
      return jsonResponse(
        success({
          items: fromSheet,
          source: "sheet",
        })
      );
    }

    // fallback mock list
    const items = Object.values(MOCK_USERS).map((r) => ({
      email: r.user.email,
      hoTen: r.user.hoTen,
      role: r.user.role,
      quanly: r.user.quanly,
      active: true,
    }));
    return jsonResponse(success({ items, source: "mock" }));
  } catch (e) {
    console.error(e);
    return jsonResponse(error("SYSTEM_UNEXPECTED_ERROR", "Lỗi"), 500);
  }
}
