"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ReportSubNav } from "@/components/ReportSubNav";
import { ACTION, clientHasAny, readClientUser } from "@/lib/nav-access";
import { DeliveryEditorModal } from "@/components/DeliveryEditorModal";

type Row = {
  detailId: string;
  orderId: string;
  orderDate: string;
  supplierId: string;
  supplierName: string;
  vehicleId: string;
  vehiclePlate: string;
  productId: string;
  productName: string;
  transportTypeId: string;
  transportType: string;
  quantity: number;
  delivered: number;
  remaining: number;
  status: string;
  statusLabel: string;
  actualReceived?: number;
  receivedDate?: string;
  isDuyenHa?: boolean;
  tyleChiahet?: number;
  canWrite?: boolean;
};

type VehicleSum = {
  vehiclePlate: string;
  remaining: number;
  count: number;
};

function defaultRange(): { from: string; to: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return { from: `${y}-${m}-01`, to: `${y}-${m}-${d}` };
}

function fmtNum(n: unknown, digits = 2) {
  const v = Number(n) || 0;
  return v.toLocaleString("vi-VN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
}

function fmtDate(s: string) {
  if (!s || s.length < 10) return s || "";
  const [y, m, d] = s.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

export default function XeChuaGiaoPage() {
  const range0 = useMemo(() => defaultRange(), []);
  const [fromDate, setFromDate] = useState(range0.from);
  const [toDate, setToDate] = useState(range0.to);
  const [q, setQ] = useState("");
  const [qDeb, setQDeb] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQDeb(q), 350);
    return () => clearTimeout(t);
  }, [q]);
  const [sortBy, setSortBy] = useState<keyof Row | "">("");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  function toggleSort(k: keyof Row) {
    if (sortBy === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortBy(k);
      setSortDir("asc"); // lần đầu: nhỏ → lớn / A → Z / cũ → mới
    }
  }
  const [transportTypeId, setTransportTypeId] = useState("");
  const [htvtOptions, setHtvtOptions] = useState<{ id: string; label: string }[]>([]);
  const [items, setItems] = useState<Row[]>([]);
  const [summaryByVehicle, setSummaryByVehicle] = useState<VehicleSum[]>([]);
  const [totalRemaining, setTotalRemaining] = useState(0);
  const [meta, setMeta] = useState<{
    total?: number;
    page?: number;
    totalPages?: number;
  }>({});
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [showVehicleSum, setShowVehicleSum] = useState(false);
  const [deliverRow, setDeliverRow] = useState<{
    row: Row;
    mode: "real" | "view";
  } | null>(null);
  // Cùng điều kiện nút Giao ở tab Giao hàng: quyền DELIVERY_UPDATE + quyền ghi đơn cha
  const canUpdateDelivery = clientHasAny(readClientUser(), [
    ...ACTION.deliveryUpdate,
  ]);

  const load = useCallback(
    async (p = 1) => {
      const token = localStorage.getItem("token");
      if (!token) return;
      setLoading(true);
      setErr("");
      try {
        const qs = new URLSearchParams({
          fromDate,
          toDate,
          page: String(p),
          pageSize: "50",
        });
        if (qDeb.trim()) qs.set("q", qDeb.trim());
        if (transportTypeId) qs.set("transportTypeId", transportTypeId);
        if (sortBy) {
          qs.set("sortBy", sortBy);
          qs.set("sortDir", sortDir);
        }
        const res = await fetch(
          `/api/v1/reports/unfinished-vehicles?${qs}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        const json = await res.json();
        if (!json.success) {
          setErr(json.error?.message || "Lỗi tải báo cáo");
          setItems([]);
          setSummaryByVehicle([]);
          return;
        }
        setItems(json.data || []);
        setMeta(json.meta || {});
        setHtvtOptions(json.meta?.transportTypes || []);
        setSummaryByVehicle(json.meta?.summaryByVehicle || []);
        setTotalRemaining(Number(json.meta?.totalRemaining) || 0);
        setPage(p);
      } catch {
        setErr("Không kết nối API");
      } finally {
        setLoading(false);
      }
    },
    [fromDate, toDate, qDeb, sortBy, sortDir, transportTypeId]
  );

  useEffect(() => {
    load(1);
  }, [load]);

  function exportCsv() {
    const headers = [
      "Ngày đặt",
      "Biển số xe",
      "Hình thức vận tải",
      "Hàng hóa",
      "Số lượng",
      "Đã giao",
      "Còn phải giao",
      "Trạng thái xe",
    ];
    const lines = [headers.join(",")];
    for (const r of items) {
      lines.push(
        [
          fmtDate(r.orderDate),
          r.vehiclePlate,
          `"${(r.transportType || "").replace(/"/g, '""')}"`,
          `"${(r.productName || "").replace(/"/g, '""')}"`,
          r.quantity,
          r.delivered,
          r.remaining,
          r.statusLabel,
        ].join(",")
      );
    }
    const blob = new Blob(["\uFEFF" + lines.join("\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `xe-chua-giao-${fromDate}_${toDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4 max-w-full">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-800">Báo cáo</h2>
          <p className="text-xs text-slate-500">
            Xe chưa giao hết · {meta.total ?? 0} dòng · Còn phải giao:{" "}
            <span className="font-semibold text-amber-700">
              {fmtNum(totalRemaining)} tấn
            </span>
          </p>
        </div>
      </div>

      <ReportSubNav />

      <div className="bg-white rounded-xl border border-slate-200 p-3 md:p-4 space-y-3 shadow-sm">
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="text-[11px] font-semibold text-slate-500 block mb-1">
              Từ ngày đặt
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="text-sm border border-slate-200 rounded-lg px-2 py-1.5"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-slate-500 block mb-1">
              Đến ngày đặt
            </label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="text-sm border border-slate-200 rounded-lg px-2 py-1.5"
            />
          </div>
          <button
            type="button"
            onClick={() => load(1)}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white"
          >
            Chấp nhận
          </button>
          <button
            type="button"
            onClick={() => setShowVehicleSum((v) => !v)}
            className="px-3 py-2 text-xs font-medium rounded-lg bg-white border border-slate-200"
          >
            {showVehicleSum ? "Ẩn tổng theo xe" : "Tổng theo xe"}
          </button>
          <button
            type="button"
            onClick={exportCsv}
            disabled={!items.length}
            className="px-3 py-2 text-xs font-medium rounded-lg bg-white border border-slate-200 disabled:opacity-40"
          >
            Xuất CSV
          </button>
        </div>
        <div className="flex gap-2">
          <select
            value={transportTypeId}
            onChange={(e) => setTransportTypeId(e.target.value)}
            className="px-3 py-2.5 text-sm border border-slate-300 rounded-xl bg-white shadow-sm focus:ring-2 focus:ring-sky-400 focus:outline-none"
            aria-label="Lọc theo hình thức vận tải"
          >
            <option value="">Tất cả hình thức vận tải</option>
            {htvtOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Tìm mã đơn, biển số, hàng hóa, NCC…"
            className="flex-1 w-full min-w-0 px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl bg-white shadow-sm focus:ring-2 focus:ring-sky-400 focus:outline-none"
          />
        </div>
        <p className="text-[11px] text-slate-400">
          Lọc theo <strong>ngày đặt hàng</strong>. Chỉ hiển thị xe Đã nhận / Đang
          giao còn phải giao &gt; 0. Tổng thực giao lấy đủ các lần giao (kể cả năm
          khác năm đặt).
        </p>
      </div>

      {err && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">
          {err}
        </div>
      )}

      {showVehicleSum && summaryByVehicle.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
          <div className="px-3 py-2 bg-amber-50 border-b border-amber-100 text-xs font-semibold text-amber-800">
            Tổng còn phải giao theo xe
          </div>
          <div className="overflow-x-auto max-h-56">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-slate-600 text-xs">
                  <th className="px-3 py-2 text-left">Biển số xe</th>
                  <th className="px-3 py-2 text-right">Số CT</th>
                  <th className="px-3 py-2 text-right">Còn phải giao (tấn)</th>
                </tr>
              </thead>
              <tbody>
                {summaryByVehicle.map((v) => (
                  <tr
                    key={v.vehiclePlate}
                    className="border-t border-slate-100"
                  >
                    <td className="px-3 py-1.5 font-medium">{v.vehiclePlate}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {v.count}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-amber-700 font-semibold">
                      {fmtNum(v.remaining)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {loading ? (
        <div className="text-center py-12 text-slate-400 text-sm">Đang tải…</div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="bg-slate-100 text-slate-600 text-xs">
                  <th
                    className="px-3 py-2 text-left cursor-pointer select-none whitespace-nowrap hover:text-slate-900"
                    onClick={() => toggleSort("orderDate")}
                    aria-sort={sortBy === "orderDate" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                    title="Bấm để sắp xếp"
                  >
                    Ngày đặt
                    <span className="ml-1 text-[10px] text-slate-400">
                      {sortBy === "orderDate" ? (sortDir === "asc" ? "▲" : "▼") : "↕"}
                    </span>
                  </th>
                  
                  
                  <th
                    className="px-3 py-2 text-left cursor-pointer select-none whitespace-nowrap hover:text-slate-900"
                    onClick={() => toggleSort("vehiclePlate")}
                    aria-sort={sortBy === "vehiclePlate" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                    title="Bấm để sắp xếp"
                  >
                    Biển số xe
                    <span className="ml-1 text-[10px] text-slate-400">
                      {sortBy === "vehiclePlate" ? (sortDir === "asc" ? "▲" : "▼") : "↕"}
                    </span>
                  </th>
                  <th
                    className="px-3 py-2 text-left cursor-pointer select-none whitespace-nowrap hover:text-slate-900"
                    onClick={() => toggleSort("transportType")}
                    aria-sort={sortBy === "transportType" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                    title="Bấm để sắp xếp"
                  >
                    Hình thức vận tải
                    <span className="ml-1 text-[10px] text-slate-400">
                      {sortBy === "transportType" ? (sortDir === "asc" ? "▲" : "▼") : "↕"}
                    </span>
                  </th>
                  <th
                    className="px-3 py-2 text-left cursor-pointer select-none whitespace-nowrap hover:text-slate-900"
                    onClick={() => toggleSort("productName")}
                    aria-sort={sortBy === "productName" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                    title="Bấm để sắp xếp"
                  >
                    Hàng hóa
                    <span className="ml-1 text-[10px] text-slate-400">
                      {sortBy === "productName" ? (sortDir === "asc" ? "▲" : "▼") : "↕"}
                    </span>
                  </th>
                  <th
                    className="px-3 py-2 text-right cursor-pointer select-none whitespace-nowrap hover:text-slate-900"
                    onClick={() => toggleSort("quantity")}
                    aria-sort={sortBy === "quantity" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                    title="Bấm để sắp xếp"
                  >
                    Số lượng
                    <span className="ml-1 text-[10px] text-slate-400">
                      {sortBy === "quantity" ? (sortDir === "asc" ? "▲" : "▼") : "↕"}
                    </span>
                  </th>
                  <th
                    className="px-3 py-2 text-right cursor-pointer select-none whitespace-nowrap hover:text-slate-900"
                    onClick={() => toggleSort("delivered")}
                    aria-sort={sortBy === "delivered" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                    title="Bấm để sắp xếp"
                  >
                    Đã giao
                    <span className="ml-1 text-[10px] text-slate-400">
                      {sortBy === "delivered" ? (sortDir === "asc" ? "▲" : "▼") : "↕"}
                    </span>
                  </th>
                  <th
                    className="px-3 py-2 text-right cursor-pointer select-none whitespace-nowrap hover:text-slate-900"
                    onClick={() => toggleSort("remaining")}
                    aria-sort={sortBy === "remaining" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                    title="Bấm để sắp xếp"
                  >
                    Còn phải giao
                    <span className="ml-1 text-[10px] text-slate-400">
                      {sortBy === "remaining" ? (sortDir === "asc" ? "▲" : "▼") : "↕"}
                    </span>
                  </th>
                  <th
                    className="px-3 py-2 text-left cursor-pointer select-none whitespace-nowrap hover:text-slate-900"
                    onClick={() => toggleSort("statusLabel")}
                    aria-sort={sortBy === "statusLabel" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                    title="Bấm để sắp xếp"
                  >
                    Trạng thái xe
                    <span className="ml-1 text-[10px] text-slate-400">
                      {sortBy === "statusLabel" ? (sortDir === "asc" ? "▲" : "▼") : "↕"}
                    </span>
                  </th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">
                    Hành động
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((r) => (
                  <tr
                    key={r.detailId}
                    className="border-t border-slate-100 hover:bg-slate-50"
                  >
                    <td className="px-3 py-2 whitespace-nowrap">
                      {fmtDate(r.orderDate)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-medium">
                      {r.vehiclePlate}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {r.transportType || "—"}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {r.productName}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {fmtNum(r.quantity)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {fmtNum(r.delivered)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold text-amber-700">
                      {fmtNum(r.remaining)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[11px] font-medium ${
                          r.status === "DELIVERING"
                            ? "bg-sky-50 text-sky-700"
                            : "bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        {r.statusLabel}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-center whitespace-nowrap">
                      {(() => {
                        const canDeliver =
                          canUpdateDelivery && r.canWrite !== false;
                        return (
                          <button
                            type="button"
                            onClick={() =>
                              setDeliverRow({
                                row: r,
                                mode: canDeliver ? "real" : "view",
                              })
                            }
                            className={`min-h-[28px] min-w-[56px] px-3 rounded-md text-xs font-semibold border active:opacity-80 ${
                              canDeliver
                                ? "bg-sky-600 text-white border-sky-700 hover:bg-sky-700"
                                : "bg-white text-slate-700 border-slate-400"
                            }`}
                          >
                            {canDeliver ? "Giao" : "Xem"}
                          </button>
                        );
                      })()}
                    </td>
                  </tr>
                ))}
                {!items.length && (
                  <tr>
                    <td
                      colSpan={9}
                      className="text-center py-10 text-slate-400"
                    >
                      Không có xe còn phải giao trong khoảng ngày đặt đã chọn
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {(meta.totalPages || 1) > 1 && (
            <div className="flex justify-center gap-2 p-3 border-t border-slate-100">
              <button
                disabled={page <= 1}
                onClick={() => load(page - 1)}
                className="px-3 py-1 text-xs rounded border disabled:opacity-40"
              >
                Trước
              </button>
              <span className="text-xs text-slate-500 self-center">
                Trang {page}/{meta.totalPages || 1}
              </span>
              <button
                disabled={page >= (meta.totalPages || 1)}
                onClick={() => load(page + 1)}
                className="px-3 py-1 text-xs rounded border disabled:opacity-40"
              >
                Sau
              </button>
            </div>
          )}
        </div>
      )}
      {deliverRow && (
        <DeliveryEditorModal
          key={`${deliverRow.row.detailId}-${deliverRow.mode}`}
          mode={deliverRow.mode}
          summary={{
            detailId: deliverRow.row.detailId,
            vehiclePlate: deliverRow.row.vehiclePlate,
            vehicleId: deliverRow.row.vehicleId,
            productName: deliverRow.row.productName,
            productId: deliverRow.row.productId,
            quantity: deliverRow.row.quantity,
            actualReceived: deliverRow.row.actualReceived,
            actualDelivered: deliverRow.row.delivered,
            receivedDate: deliverRow.row.receivedDate,
            isDuyenHa: !!deliverRow.row.isDuyenHa,
            tyleChiahet: Number(deliverRow.row.tyleChiahet) || 0,
            orderDate: deliverRow.row.orderDate,
          }}
          onClose={() => setDeliverRow(null)}
          onSaved={() => load(page)}
        />
      )}
    </div>
  );
}
