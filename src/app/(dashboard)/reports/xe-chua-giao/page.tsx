"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ReportSubNav } from "@/components/ReportSubNav";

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
  quantity: number;
  delivered: number;
  remaining: number;
  status: string;
  statusLabel: string;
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
        setSummaryByVehicle(json.meta?.summaryByVehicle || []);
        setTotalRemaining(Number(json.meta?.totalRemaining) || 0);
        setPage(p);
      } catch {
        setErr("Không kết nối API");
      } finally {
        setLoading(false);
      }
    },
    [fromDate, toDate, qDeb]
  );

  useEffect(() => {
    load(1);
  }, [load]);

  function exportCsv() {
    const headers = [
      "Ngày đặt",
      "Mã đơn",
      "Nhà cung cấp",
      "Biển số xe",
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
          r.orderId,
          `"${(r.supplierName || "").replace(/"/g, '""')}"`,
          r.vehiclePlate,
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
        <div>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Tìm mã đơn, biển số, hàng hóa, NCC…"
            className="w-full min-w-0 px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl bg-white shadow-sm focus:ring-2 focus:ring-sky-400 focus:outline-none"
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
                  <th className="px-3 py-2 text-left">Ngày đặt</th>
                  <th className="px-3 py-2 text-left">Mã đơn</th>
                  <th className="px-3 py-2 text-left">Nhà cung cấp</th>
                  <th className="px-3 py-2 text-left">Biển số xe</th>
                  <th className="px-3 py-2 text-left">Hàng hóa</th>
                  <th className="px-3 py-2 text-right">Số lượng</th>
                  <th className="px-3 py-2 text-right">Đã giao</th>
                  <th className="px-3 py-2 text-right">Còn phải giao</th>
                  <th className="px-3 py-2 text-left">Trạng thái xe</th>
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
                      {r.orderId}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {r.supplierName}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-medium">
                      {r.vehiclePlate}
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
    </div>
  );
}
