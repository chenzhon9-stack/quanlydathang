/** Parity V21 `_dynamicGroupBy_` / `_applyDynamicSort_` */

export type Measure = { field: string; agg: "SUM" | "COUNT" };

/**
 * Chiều → field mã trong raw row (dùng cho drill-down: lọc theo MÃ, không theo tên hiển thị).
 * Chiều ngày / phân loại / mã đơn dùng chính giá trị hiển thị.
 */
/** Giá trị đại diện cho "không có mã" trong _ids / bộ lọc drill-down. */
export const NONE_ID = "__NONE__";

export const DIM_ID_FIELD: Record<string, string> = {
  ncc: "MaNCC",
  hangHoa: "MaHH",
  khachHang: "MaKh",
  xe: "MaXe",
  htvt: "MaHTVT",
  dvt: "MaDVT",
  phanLoai: "phanLoai",
  maDon: "maDon",
  ngayGiao: "ngayGiao",
  ngayNhan: "ngayNhan",
  ngayDat: "ngayDat",
  trangThaiDon: "trangThaiDon",
};

/** Chiều ẩn: cho phép groupBy dù không nằm trong schema (panel chi tiết). */
export const HIDDEN_GROUP_DIMS = ["maDon", "orderFile"];

export function dynamicGroupBy(
  rows: Record<string, unknown>[],
  groupKeys: string[],
  measures: Measure[],
  withIds = false
): Record<string, unknown>[] {
  if (!rows.length) return [];
  if (!groupKeys.length) {
    // no group → one total row
    const g: Record<string, unknown> = {};
    measures.forEach((m) => {
      g[m.field] = 0;
    });
    rows.forEach((row) => {
      measures.forEach((m) => {
        const val = Number(row[m.field]) || 0;
        if (m.agg === "SUM") g[m.field] = (g[m.field] as number) + val;
        else g[m.field] = (g[m.field] as number) + 1;
      });
    });
    return [g];
  }

  const groups: Record<string, Record<string, unknown>> = {};
  rows.forEach((row) => {
    const keys = groupKeys.map((k) => String(row[k] ?? ""));
    const composite = keys.join(" ||| ");
    if (!groups[composite]) {
      const g: Record<string, unknown> = {};
      groupKeys.forEach((k) => {
        g[k] = row[k] ?? "";
      });
      measures.forEach((m) => {
        g[m.field] = 0;
      });
      if (withIds) g._ids = {} as Record<string, string[]>;
      groups[composite] = g;
    }
    const item = groups[composite];
    if (withIds) {
      // Gộp theo tên hiển thị (parity V21) nhưng giữ MỌI mã của nhóm → lọc drill-down khớp đúng số liệu dòng.
      const ids = item._ids as Record<string, string[]>;
      for (const k of groupKeys) {
        const f = DIM_ID_FIELD[k];
        if (!f) continue;
        // Mã trống → NONE_ID (để drill-down lọc đúng nhóm "chưa có mã", không bỏ qua chiều đó)
        const v = String(row[f] ?? "").trim() || NONE_ID;
        const arr = ids[k] || (ids[k] = []);
        if (!arr.includes(v)) arr.push(v);
      }
    }
    measures.forEach((m) => {
      const val = Number(row[m.field]) || 0;
      if (m.agg === "SUM") item[m.field] = (item[m.field] as number) + val;
      else item[m.field] = (item[m.field] as number) + 1;
    });
  });
  return Object.values(groups);
}

export function applyDynamicSort(
  rows: Record<string, unknown>[],
  sortBy?: string,
  sortOrder: "asc" | "desc" = "desc"
): Record<string, unknown>[] {
  if (!sortBy || !rows.length) return rows;
  return rows.slice().sort((a, b) => {
    const va = a[sortBy];
    const vb = b[sortBy];
    const na = typeof va === "number";
    const nb = typeof vb === "number";
    if (na && nb) {
      return sortOrder === "desc"
        ? (vb as number) - (va as number)
        : (va as number) - (vb as number);
    }
    const sa = String(va ?? "").toLowerCase();
    const sb = String(vb ?? "").toLowerCase();
    if (sa === sb) return 0;
    const cmp = sa < sb ? -1 : 1;
    return sortOrder === "desc" ? -cmp : cmp;
  });
}

/** Schema cột báo cáo V21 */
export const REPORT_SCHEMAS = {
  thuc_nhan: {
    dimensions: [
      { key: "ncc", header: "Nhà cung cấp" },
      { key: "hangHoa", header: "Hàng hóa" },
      { key: "phanLoai", header: "Phân loại" },
      { key: "htvt", header: "Hình thức VT" },
      { key: "dvt", header: "ĐVVT" },
      { key: "xe", header: "Xe" },
      { key: "ngayNhan", header: "Ngày nhận" },
    ],
    measures: [
      { key: "thucNhan", header: "Thực nhận (tấn)", format: "num" },
      { key: "soChuyenNhan", header: "Số chuyến", format: "int" },
    ],
    defaultGroupBy: ["ncc", "hangHoa"],
    defaultSort: "thucNhan",
  },
  thuc_giao: {
    dimensions: [
      { key: "khachHang", header: "Khách hàng" },
      { key: "hangHoa", header: "Hàng hóa" },
      { key: "phanLoai", header: "Phân loại" },
      { key: "htvt", header: "Hình thức VT" },
      { key: "dvt", header: "ĐVVT" },
      { key: "xe", header: "Xe" },
      { key: "ngayGiao", header: "Ngày giao" },
    ],
    measures: [
      { key: "thucGiao", header: "Thực giao (tấn)", format: "num" },
      { key: "soChuyenGiao", header: "Số chuyến", format: "int" },
    ],
    defaultGroupBy: ["khachHang", "hangHoa"],
    defaultSort: "thucGiao",
  },
  giao_nhan: {
    dimensions: [
      { key: "xe", header: "Xe" },
      { key: "khachHang", header: "Khách hàng" },
      { key: "hangHoa", header: "Hàng hóa" },
      { key: "ncc", header: "Nhà cung cấp" },
      { key: "ngayGiao", header: "Ngày giao" },
      { key: "dvt", header: "ĐVVT" },
    ],
    measures: [
      { key: "khGiao", header: "KH giao (tấn)", format: "num" },
      { key: "thucGiao", header: "Thực giao (tấn)", format: "num" },
      { key: "chenhLech", header: "Chênh lệch (tấn)", format: "num" },
      { key: "soChuyenGiao", header: "Số chuyến", format: "int" },
    ],
    defaultGroupBy: ["xe", "khachHang", "hangHoa"],
    defaultSort: "thucGiao",
  },
  doi_chieu: {
    dimensions: [
      { key: "ncc", header: "Nhà cung cấp" },
      { key: "hangHoa", header: "Hàng hóa" },
      { key: "xe", header: "Xe" },
      { key: "phanLoai", header: "Phân loại" },
      { key: "maDon", header: "Mã đơn" },
    ],
    measures: [
      { key: "thucNhan", header: "Nhận (tấn)", format: "num" },
      { key: "thucGiao", header: "Giao (tấn)", format: "num" },
      { key: "ton", header: "Tồn (tấn)", format: "num" },
      { key: "soChiTiet", header: "Số CT", format: "int" },
    ],
    defaultGroupBy: ["ncc", "hangHoa"],
    defaultSort: "thucNhan",
  },
  van_tai: {
    dimensions: [
      { key: "dvt", header: "ĐVVT" },
      { key: "xe", header: "Xe" },
      { key: "khachHang", header: "Khách hàng" },
      { key: "hangHoa", header: "Hàng hóa" },
      { key: "ngayGiao", header: "Ngày giao" },
      { key: "htvt", header: "Hình thức VT" },
    ],
    measures: [
      { key: "thucGiao", header: "Thực giao (tấn)", format: "num" },
      { key: "thucNhan", header: "Thực nhận (tấn)", format: "num" },
      { key: "soChuyenVT", header: "Số chuyến", format: "int" },
    ],
    defaultGroupBy: ["dvt", "xe"],
    defaultSort: "thucGiao",
  },
  vong_doi: {
    dimensions: [
      { key: "maDon", header: "Mã đơn" },
      { key: "ncc", header: "Nhà cung cấp" },
      { key: "trangThaiDon", header: "Trạng thái đơn" },
      { key: "ngayDat", header: "Ngày đặt" },
      { key: "user", header: "Người tạo" },
    ],
    measures: [
      { key: "soChiTiet", header: "Số chi tiết", format: "int" },
      { key: "soLuongDat", header: "SL đặt (tấn)", format: "num" },
      { key: "thucNhan", header: "Thực nhận (tấn)", format: "num" },
      { key: "thucGiao", header: "Thực giao (tấn)", format: "num" },
      { key: "soChuyenGiao", header: "Số chuyến giao", format: "int" },
      { key: "tyLeNhan", header: "% Nhận", format: "num" },
      { key: "tyLeGiao", header: "% Giao/Nhận", format: "num" },
    ],
    defaultGroupBy: ["maDon", "ncc", "trangThaiDon"],
    defaultSort: "ngayDat",
  },
} as const;

export type ReportType = keyof typeof REPORT_SCHEMAS;
