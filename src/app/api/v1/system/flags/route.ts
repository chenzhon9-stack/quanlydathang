import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { success, error, jsonResponse } from "@/lib/api";
import { isDeliveryExportDisabled } from "@/lib/system-flags";
import { isExportOwner } from "@/lib/export-owner";

/**
 * GET /api/v1/system/flags — cờ vận hành cho giao diện (cần đăng nhập, không chứa dữ liệu nhạy cảm).
 * UI chỉ dùng để ẩn/khóa nút; nơi thực thi vẫn tự kiểm tra cờ.
 */
export async function GET(req: NextRequest) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || null;
  const user = getCurrentUser(token);
  if (!user) return jsonResponse(error("AUTH_REQUIRED", "Chưa đăng nhập"), 401);
  return jsonResponse(success({ deliveryExportDisabled: await isDeliveryExportDisabled(), canExport: isExportOwner(user.email) }));
}
