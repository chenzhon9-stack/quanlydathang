import { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth-guard";

import { success, error, jsonResponse } from "@/lib/api";
import { isDeliveryExportDisabled } from "@/lib/system-flags";
import { isExportOwner } from "@/lib/export-owner";

/**
 * GET /api/v1/system/flags — cờ vận hành cho giao diện (cần đăng nhập, không chứa dữ liệu nhạy cảm).
 * UI chỉ dùng để ẩn/khóa nút; nơi thực thi vẫn tự kiểm tra cờ.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth.response) return auth.response;
  const user = auth.user;
  return jsonResponse(success({ deliveryExportDisabled: await isDeliveryExportDisabled(), canExport: isExportOwner(user.email) }));
}
