export type Role =
  | "ADMIN"
  | "MANAGER"
  | "PURCHASE"
  | "DISPATCHER"
  | "SALES"
  | "VIEWER"
  | "ACCOUNTANT"
  | "CUSTOMER_ACCOUNTANT"
  | "ACCOUNT";

export type ScopeType = "ALL" | "OWNER" | "MANAGEMENT" | "OWN_CUSTOMER" | "UNION";

export type OrderStatus = "NEW" | "PROCESSING" | "DONE" | "CANCEL";
export type DetailStatus =
  | "NEW"
  | "ORDERED"
  | "RECEIVED"
  | "DELIVERING"
  | "DONE"
  | "CANCEL"
  | "DELETE";

export type PhanLoaiHH = "Bao" | "Roi" | "Khac";

export interface UserContext {
  email: string;
  hoTen: string;
  role: Role;
  /** V21.07 multi-role — toàn bộ RoleCode active từ UserRoles */
  roles?: Role[];
  quanly: string;
  permissions: string[];
}

export interface AccessScope {
  role: Role;
  /** V21.07 multi-role */
  roles?: Role[];
  scopeType: ScopeType;
  ownerEmail?: string;
  quanly?: string;
  customerIds?: string[];
  supplierIds?: string[];
  /** UNION flags — khi user có nhiều role khác nhánh scope */
  allowOwner?: boolean;
  allowManagement?: boolean;
  allowOwnCustomer?: boolean;
}

export interface Order {
  orderId: string;
  /** yyyy-MM-dd — lọc / hiển thị */
  orderDate: string;
  /**
   * NgayDatHang gốc (có giờ nếu Sheet có) — canReset / DHA 14h.
   */
  orderDateTime?: string;
  supplierId: string;
  supplierName?: string;
  /**
   * Hình thức gửi từ DM_NCC.HinhThucGui (Email | Zalo | APP…).
   * BE listOrders/getOrder gắn từ master — UI cảnh báo sớm khi bấm Gửi.
   */
  sendMethod?: string;
  sendCount: number;
  status: OrderStatus;
  detailCount: number;
  cancelledDetailCount: number;
  orderFile?: string;
  pendingMail: boolean;
  mailSentAt?: string;
  resendMail: boolean;
  createdBy: string;
  /** Có thể reset đơn theo rule V21 (ngày + còn xe chưa nhận) */
  canReset?: boolean;
  /**
   * Có thể hủy/xóa đơn trên UI (V21 D112):
   * false nếu ≥1 CT đã nhận/giao (ThucNhan>0 hoặc TT ∈ Đã nhận|Đang giao|Hoàn thành).
   * BE cancelOrder vẫn enforce lại.
   */
  canCancelOrder?: boolean;
  /**
   * Đơn nằm trong resolveWriteScope của user (OWNER / MANAGEMENT / OWN_CUSTOMER / UNION ghi).
   * UI chỉ hiện Thêm/Gửi/Xóa/Hủy/Reset khi true (+ permission tương ứng).
   * List vẫn có thể hiện đơn chỉ-đọc (DISPATCHER+VIEWER xem theo Quanly).
   */
  canWrite?: boolean;
}

export interface OrderDetail {
  detailId: string;
  orderId: string;
  orderDate: string;
  supplierId: string;
  supplierName?: string;
  vehicleId: string;
  vehiclePlate?: string;
  productId: string;
  productName?: string;
  quantity: number;
  regionId: string;
  regionName?: string;
  warehouse?: string;
  note?: string;
  status: DetailStatus;
  receivedDate?: string;
  actualReceived?: number;
  /** Tổng ThucGiao active từ Chitiet_Giaohang */
  actualDelivered?: number;
  transportTypeId?: string;
  transportTypeName?: string;
  /** MaDVT từ DonHang_VanTai (CT_VT) — thuê ngoài */
  carrierId?: string;
  carrierName?: string;
  isDuyenHa?: boolean;
  phanLoai?: PhanLoaiHH;
  /** TyleChiahet từ DM_HangHoa (enrich lúc list) */
  tyleChiahet?: number;
  /** Link PDF đơn (từ DonHang.FileDonhang) */
  orderFile?: string;
  /**
   * Đơn cha nằm trong write-scope của user.
   * UI ẩn Nhận/Hủy/Sửa KH/Giao khi false (vẫn xem được nếu trong read-scope).
   */
  canWrite?: boolean;
}

/**
 * Dòng giao hàng (GH) + các field enrich từ CT / master / giá mua.
 * Chỉ deliveryId/detailId/customerId/plannedQty là cột GH gốc;
 * còn lại optional — gán lúc list (DeliveryService) hoặc export.
 */
export interface Delivery {
  deliveryId: string;
  detailId: string;
  /** MaDon từ CT */
  orderId?: string;
  orderFile?: string;
  /** MaNCC từ CT — scope MANAGEMENT/UNION */
  supplierId?: string;
  /** Tên NCC (DM_NCC) — chỉ để hiển thị / tìm kiếm */
  supplierName?: string;
  customerId: string;
  customerName?: string;
  customerDetail?: string;
  plannedQty: number;
  actualQty?: number;
  deliveryDate?: string;
  /** Ngày đặt lệnh (từ DonHang_Chitiet / DH) — gom nhóm V21 */
  orderDate?: string;
  vehicleId?: string;
  vehiclePlate?: string;
  /** Hình thức vận tải từ CT (enrich) */
  transportTypeId?: string;
  transportTypeName?: string;
  /** MaDVT — từ CT_VT hoặc map xe (enrich list / export) */
  carrierId?: string;
  carrierName?: string;
  productId?: string;
  productName?: string;
  /** Makv từ CT (enrich) — resolve đơn giá */
  regionId?: string;
  regionName?: string;
  /** Kho xuất từ CT (enrich) */
  warehouse?: string;
  note?: string;
  deleted?: boolean;
  /** Trạng thái CT (enrich) */
  detailStatus?: string;
  actualReceived?: number;
  /** Ngày nhận từ CT — khóa ngày giao */
  receivedDate?: string;
  isDuyenHa?: boolean;
  /**
   * Đơn giá mua resolve từ DM_GiaMua (enrich list khi withPrice).
   * null = chưa nhận / không có giá — hiển thị "—".
   */
  unitPrice?: number | null;
  /**
   * Hình thức gửi đơn NCC (DM_NCC.HinhThucGui) — enrich list, chỉ hiển thị.
   * Email | Zalo | APP …
   */
  sendMethod?: string;
  /**
   * Đơn cha nằm trong write-scope — UI khóa Sửa KH / Giao khi false.
   */
  canWrite?: boolean;
}

export interface ProductionPlan {
  id: string;
  programName: string;
  supplierId: string;
  supplierName?: string;
  productIds: string[];
  fromDate: string;
  toDate: string;
  plannedQuantity: number;
  actualQuantity: number;
  status: string;
  note?: string;
  createdBy: string;
  createdAt: string;
  updatedAt?: string;
}

export interface Payable {
  id: string;
  date: string;
  supplierId: string;
  supplierName?: string;
  type: "THANH_TOAN" | "CHIET_KHAU" | "DOI_TRU" | "DIEU_CHINH_GIAM" | "DIEU_CHINH_TANG";
  amount: number;
  productId?: string;
  regionId?: string;
  detailId?: string;
  documentNo?: string;
  description?: string;
  createdBy: string;
  createdAt: string;
  active: boolean;
}

export interface OpeningBalance {
  id: string;
  year: number;
  supplierId: string;
  supplierName?: string;
  openingAmount: number;
  note?: string;
  closedBy?: string;
  closedAt?: string;
  active: boolean;
}

export interface ReportFilter {
  fromDate?: string;
  toDate?: string;
  year?: number;
  supplierId?: string;
  customerId?: string;
  productId?: string;
  phanLoai?: PhanLoaiHH[];
  page?: number;
  pageSize?: number;
}

export interface PaginatedResult<T> {
  data: T[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta?: Record<string, unknown>;
}

export interface ApiError {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export type ApiResponse<T> = ApiSuccess<T> | ApiError;
