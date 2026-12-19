"use client";

import { useEffect, useMemo, useState } from "react";
import type { ReportType } from "@/lib/reports/dynamic-group";

export type DrillIds = Record<string, string[]>;

export interface DrillContext {
  type: ReportType;
  fromDate: string;
  toDate: string;
  label: string;
  ids: DrillIds;
  /** Giá trị đã gộp của dòng được bấm (measure key → số) */
  values: Record<string, number>;
  measures: { key: string; header: string; format?: string }[];
}

type Row = Record<string, unknown>;

/** Chuyến chi tiết: báo cáo nhận → chuyến nhận; còn lại → chuyến giao. */
const TRIP_CFG: Record<
  "nhan" | "giao",
  {
    type: ReportType;
    groupBy: string[];
    dateKey: string;
    measure: string;
    measureLabel: string;
    partyKey: string;
    partyLabel: string;
    allowIds: string[];
  }
> = {
  nhan: {
    type: "thuc_nhan",
    groupBy: ["ngayNhan", "xe", "ncc", "hangHoa", "maDon", "orderFile"],
    dateKey: "ngayNhan",
    measure: "thucNhan",
    measureLabel: "Thực nhận (tấn)",
    partyKey: "ncc",
    partyLabel: "Nhà cung cấp",
    allowIds: [
      "ncc", "hangHoa", "xe", "htvt", "dvt", "phanLoai", "maDon", "ngayNhan",
    ],
  },
  giao: {
    type: "thuc_giao",
    groupBy: ["ngayGiao", "xe", "khachHang", "hangHoa", "maDon", "orderFile"],
    dateKey: "ngayGiao",
    measure: "thucGiao",
    measureLabel: "Thực giao (tấn)",
    partyKey: "khachHang",
    partyLabel: "Khách hàng",
    allowIds: [
      "ncc", "hangHoa", "khachHang", "xe", "htvt", "dvt", "phanLoai", "maDon",
      "ngayGiao",
    ],
  },
};

const DATE_KEYS = ["ngayGiao", "ngayNhan", "ngayDat"];

function fmtNum(n: unknown, digits = 2) {
  const v = Number(n) || 0;
  return v.toLocaleString("vi-VN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
}

function fmtDate(s: unknown) {
  const m = String(s ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(s ?? "");
}

function shiftDay(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function daysBetween(a: string, b: string): number {
  const pa = a.split("-").map(Number);
  const pb = b.split("-").map(Number);
  return (
    Math.round(
      (Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) /
        86400000
    ) + 1
  );
}

function idsToQuery(ids: DrillIds, allow?: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(ids)) {
    if (!v?.length) continue;
    if (allow && !allow.includes(k)) continue;
    out[k] = v.join(",");
  }
  return out;
}

async function callBuilder(
  params: Record<string, string>
): Promise<{ items: Row[]; totals: Record<string, number>; total: number }> {
  const token = localStorage.getItem("token");
  const res = await fetch(
    `/api/v1/reports/builder?${new URLSearchParams(params)}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const json = await res.json();
  if (!json.success) throw new Error(json.error?.message || "Lỗi tải chi tiết");
  return {
    items: json.data.items || [],
    totals: json.data.totals || {},
    total: json.data.meta?.total ?? (json.data.items || []).length,
  };
}

export function ReportDrillPanel({
  ctx,
  onClose,
  onPrev,
  onNext,
}: {
  ctx: DrillContext;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
}) {
  const [tab, setTab] = useState<"overview" | "trips">("overview");
  const cfg = TRIP_CFG[ctx.type === "thuc_nhan" ? "nhan" : "giao"];

  const [trips, setTrips] = useState<Row[]>([]);
  const [tripTotal, setTripTotal] = useState(0);
  const [tripLoading, setTripLoading] = useState(false);
  const [tripErr, setTripErr] = useState("");

  const [prev, setPrev] = useState<Record<string, number> | null>(null);
  const [prevRange, setPrevRange] = useState<{ from: string; to: string } | null>(
    null
  );
  const [prevNote, setPrevNote] = useState("");

  const idsKey = JSON.stringify(ctx.ids);

  // Chuyến chi tiết (dùng cho cả Tổng quan: đếm xe / khách / ngày / đơn)
  useEffect(() => {
    let cancelled = false;
    setTripLoading(true);
    setTripErr("");
    callBuilder({
      type: cfg.type,
      fromDate: ctx.fromDate,
      toDate: ctx.toDate,
      groupBy: cfg.groupBy.join(","),
      sortBy: cfg.dateKey,
      sortOrder: "desc",
      pageSize: "500",
      ...idsToQuery(ctx.ids, cfg.allowIds),
    })
      .then((r) => {
        if (cancelled) return;
        setTrips(r.items);
        setTripTotal(r.total);
      })
      .catch((e) => !cancelled && setTripErr(String(e.message || e)))
      .finally(() => !cancelled && setTripLoading(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.type, ctx.fromDate, ctx.toDate, idsKey]);

  // Kỳ trước (cùng độ dài, ngay trước kỳ đang xem)
  useEffect(() => {
    let cancelled = false;
    setPrev(null);
    setPrevRange(null);
    setPrevNote("");
    if (!ctx.fromDate || !ctx.toDate) return;
    if (Object.keys(ctx.ids).some((k) => DATE_KEYS.includes(k))) {
      setPrevNote("Dòng đang nhóm theo ngày — không có so sánh kỳ trước.");
      return;
    }
    const len = daysBetween(ctx.fromDate, ctx.toDate);
    if (len < 1) return;
    const pTo = shiftDay(ctx.fromDate, -1);
    const pFrom = shiftDay(pTo, -(len - 1));
    callBuilder({
      type: ctx.type,
      fromDate: pFrom,
      toDate: pTo,
      groupBy: "_all",
      pageSize: "1",
      ...idsToQuery(ctx.ids),
    })
      .then((r) => {
        if (cancelled) return;
        setPrev(r.totals);
        setPrevRange({ from: pFrom, to: pTo });
      })
      .catch(() => !cancelled && setPrevNote("Không tải được kỳ trước."));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.type, ctx.fromDate, ctx.toDate, idsKey]);

  const stats = useMemo(() => {
    const xe = new Set<string>();
    const party = new Set<string>();
    const days = new Set<string>();
    const orders = new Set<string>();
    for (const r of trips) {
      if (r.xe) xe.add(String(r.xe));
      if (r[cfg.partyKey]) party.add(String(r[cfg.partyKey]));
      if (r[cfg.dateKey]) days.add(String(r[cfg.dateKey]));
      if (r.maDon) orders.add(String(r.maDon));
    }
    return {
      xe: xe.size,
      party: party.size,
      days: days.size,
      orders: orders.size,
    };
  }, [trips, cfg.partyKey, cfg.dateKey]);

  const [copied, setCopied] = useState(false);

  /** Copy dạng TSV (Tab giữa cột, xuống dòng giữa dòng) → dán vào Excel thành bảng. */
  async function copyTable() {
    const cell = (v: unknown) =>
      String(v ?? "").replace(/[\t\r\n]+/g, " ").trim();
    const num = (n: unknown) =>
      (Number(n) || 0).toLocaleString("vi-VN", {
        useGrouping: false,
        maximumFractionDigits: 2,
      });
    const lines = [
      ["Ngày", "Xe", cfg.partyLabel, "Hàng hóa", cfg.measureLabel].join("\t"),
      ...trips.map((r) =>
        [
          fmtDate(r[cfg.dateKey]),
          cell(r.xe),
          cell(r[cfg.partyKey]),
          cell(r.hangHoa),
          num(r[cfg.measure]),
        ].join("\t")
      ),
      ["Tổng", "", "", "", num(tripSum)].join("\t"),
    ];
    const text = lines.join("\r\n");
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  }

  const tripSum = useMemo(
    () => trips.reduce((s, r) => s + (Number(r[cfg.measure]) || 0), 0),
    [trips, cfg.measure]
  );

  return (
    <aside
      className="fixed top-0 right-0 z-40 h-full w-full sm:w-[560px] bg-white border-l border-slate-200 shadow-2xl flex flex-col"
      role="dialog"
      aria-label="Chi tiết dòng báo cáo"
    >
      <div className="flex items-start gap-2 px-4 py-3 border-b border-slate-200 bg-slate-50">
        <div className="min-w-0 flex-1">
          <div className="text-[11px] text-slate-500">
            Chi tiết · {fmtDate(ctx.fromDate)} → {fmtDate(ctx.toDate)}
          </div>
          <div className="font-semibold text-slate-800 text-sm break-words">
            {ctx.label || "(Tất cả)"}
          </div>
        </div>
        <button
          onClick={onPrev}
          disabled={!onPrev}
          title="Dòng trước (↑)"
          className="px-2 py-1 text-xs rounded border border-slate-200 bg-white disabled:opacity-30"
        >
          ↑
        </button>
        <button
          onClick={onNext}
          disabled={!onNext}
          title="Dòng kế (↓)"
          className="px-2 py-1 text-xs rounded border border-slate-200 bg-white disabled:opacity-30"
        >
          ↓
        </button>
        <button
          onClick={onClose}
          title="Đóng (Esc)"
          className="px-2 py-1 text-xs rounded border border-slate-200 bg-white"
        >
          ✕
        </button>
      </div>

      <div className="flex gap-1 px-3 pt-2 border-b border-slate-200">
        {(
          [
            ["overview", "Tổng quan"],
            ["trips", `Chuyến ${ctx.type === "thuc_nhan" ? "nhận" : "giao"}`],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`px-3 py-1.5 text-xs rounded-t-lg border-b-2 ${
              tab === k
                ? "border-blue-600 text-blue-700 font-semibold"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            {l}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-4 text-sm">
        {tab === "overview" && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              {ctx.measures.map((m) => {
                const cur = ctx.values[m.key] ?? 0;
                const p = prev?.[m.key];
                const pct =
                  p != null && p !== 0 ? ((cur - p) / Math.abs(p)) * 100 : null;
                return (
                  <div
                    key={m.key}
                    className="rounded-lg border border-slate-200 p-3"
                  >
                    <div className="text-[11px] text-slate-500">{m.header}</div>
                    <div className="text-lg font-bold tabular-nums text-slate-800">
                      {fmtNum(cur, m.format === "int" ? 0 : 2)}
                    </div>
                    {p != null && (
                      <div className="text-[11px] mt-0.5 text-slate-500">
                        Kỳ trước: {fmtNum(p, m.format === "int" ? 0 : 2)}
                        {pct != null && (
                          <span
                            className={`ml-1 font-semibold ${
                              pct >= 0 ? "text-emerald-600" : "text-rose-600"
                            }`}
                          >
                            {pct >= 0 ? "▲" : "▼"} {fmtNum(Math.abs(pct), 1)}%
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {prevRange && (
              <p className="text-[11px] text-slate-400">
                Kỳ trước: {fmtDate(prevRange.from)} → {fmtDate(prevRange.to)}
              </p>
            )}
            {prevNote && <p className="text-[11px] text-slate-400">{prevNote}</p>}

            <div>
              <div className="text-xs font-semibold text-slate-600 mb-2">
                Cơ cấu trong kỳ
              </div>
              {tripLoading ? (
                <div className="text-slate-400 text-xs">Đang tải…</div>
              ) : tripErr ? (
                <div className="text-rose-600 text-xs">{tripErr}</div>
              ) : (
                <div className="grid grid-cols-4 gap-2 text-center">
                  {[
                    ["Xe", stats.xe],
                    [cfg.partyLabel, stats.party],
                    ["Ngày", stats.days],
                    ["Đơn", stats.orders],
                  ].map(([l, v]) => (
                    <div
                      key={String(l)}
                      className="rounded-lg bg-slate-50 border border-slate-100 py-2"
                    >
                      <div className="text-base font-bold tabular-nums">{v}</div>
                      <div className="text-[10px] text-slate-500 leading-tight">
                        {l}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <button
              onClick={() => setTab("trips")}
              className="text-xs text-blue-600 hover:underline"
            >
              Xem từng chuyến →
            </button>
          </div>
        )}

        {tab === "trips" && (
          <div>
            {tripLoading ? (
              <div className="text-slate-400 text-xs">Đang tải…</div>
            ) : tripErr ? (
              <div className="text-rose-600 text-xs">{tripErr}</div>
            ) : (
              <>
                <div className="flex items-center justify-end gap-2 mb-2">
                  {copied && (
                    <span className="text-[11px] text-emerald-600">
                      Đã copy {trips.length} dòng — dán vào Excel (Ctrl+V)
                    </span>
                  )}
                  <button
                    onClick={copyTable}
                    disabled={!trips.length}
                    className="px-3 py-1 text-xs rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40"
                  >
                    📋 Copy bảng
                  </button>
                </div>
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="min-w-full text-xs">
                    <thead className="bg-slate-100 text-slate-600">
                      <tr>
                        <th className="px-2 py-2 text-left">Ngày</th>
                        <th className="px-2 py-2 text-left">Xe</th>
                        <th className="px-2 py-2 text-left">{cfg.partyLabel}</th>
                        <th className="px-2 py-2 text-left">Hàng hóa</th>
                        <th className="px-2 py-2 text-right">
                          {cfg.measureLabel}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {trips.map((r, i) => (
                        <tr key={i} className="border-t border-slate-100">
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            {fmtDate(r[cfg.dateKey])}
                          </td>
                          <td className="px-2 py-1.5 whitespace-nowrap font-medium">
                            {String(r.xe ?? "—")}
                          </td>
                          <td className="px-2 py-1.5">
                            {String(r[cfg.partyKey] ?? "")}
                          </td>
                          <td className="px-2 py-1.5">
                            {String(r.hangHoa ?? "")}
                          </td>
                          <td className="px-2 py-1.5 text-right tabular-nums font-medium">
                            {fmtNum(r[cfg.measure])}
                          </td>
                        </tr>
                      ))}
                      {!trips.length && (
                        <tr>
                          <td
                            colSpan={5}
                            className="text-center py-8 text-slate-400"
                          >
                            Không có chuyến
                          </td>
                        </tr>
                      )}
                    </tbody>
                    {trips.length > 0 && (
                      <tfoot>
                        <tr className="bg-slate-50 border-t-2 border-slate-200 font-semibold">
                          <td className="px-2 py-2" colSpan={4}>
                            Tổng ({trips.length} dòng)
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums">
                            {fmtNum(tripSum)}
                          </td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
                {tripTotal > trips.length && (
                  <p className="text-[11px] text-amber-600 mt-2">
                    Chỉ hiển thị {trips.length}/{tripTotal} dòng — thu hẹp khoảng
                    ngày để xem đủ.
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
