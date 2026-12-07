"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { VolumeCompareChart } from "@/components/VolumeCompareChart";
import { fetchJson } from "@/lib/fetch-json";

function fmt(n: number) {
  return n.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
}

export default function DashboardPage() {
  const router = useRouter();
  const [allowed, setAllowed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState({
    receivingTons: 0,
    deliveryTons: 0,
    receivingPrev: 0,
    deliveryPrev: 0,
    plans: 0,
    payables: 0,
    periodNote: "",
  });

  // Số liệu nào tải lỗi thì hiện "—" (không hiện 0 như dữ liệu thật) + nút Thử lại.
  const [failed, setFailed] = useState<string[]>([]);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const token = localStorage.getItem("token");
    const u = JSON.parse(localStorage.getItem("user") || "{}");
    const role = String(u.role || "").toUpperCase();
    if (!token) {
      router.push("/");
      return;
    }
    if (role !== "ADMIN" && role !== "MANAGER") {
      if (role === "SALES" || role === "VIEWER" || role === "ACCOUNTANT") {
        router.replace("/reports/thuc-giao");
      } else if (role === "PURCHASE" || role === "DISPATCHER") {
        router.replace("/orders");
      } else {
        router.replace("/deliveries");
      }
      return;
    }
    setAllowed(true);

    async function load() {
      const year = new Date().getFullYear();
      setLoading(true);
      try {
        const [rv, rd, r3, r4] = await Promise.all([
          fetchJson<unknown>(
            `/api/v1/reports/volume-compare?mode=ytd&metric=receiving&groupBy=phanloai&year=${year}`
          ),
          fetchJson<unknown>(
            `/api/v1/reports/volume-compare?mode=ytd&metric=delivery&groupBy=phanloai&year=${year}`
          ),
          fetchJson<unknown>(`/api/v1/reports/plans?year=${year}&pageSize=1`),
          fetchJson<unknown>(`/api/v1/reports/payables?year=${year}`),
        ]);
        const bad: string[] = [];
        if (!rv.ok) bad.push("recv");
        if (!rd.ok) bad.push("del");
        if (!r3.ok) bad.push("plans");
        if (!r4.ok) bad.push("payables");
        setFailed(bad);
        type J = Record<string, unknown>;
        const jv = (rv.ok ? rv.json : {}) as J;
        const jd = (rd.ok ? rd.json : {}) as J;
        const j3 = (r3.ok ? r3.json : {}) as J;
        const j4 = (r4.ok ? r4.json : {}) as J;

        const sumSeries = (j: {
          success?: boolean;
          data?: {
            series?: { current?: number; previous?: number }[];
            meta?: { periodNote?: string };
          };
          meta?: { periodNote?: string };
        }): { current: number; previous: number } => {
          const series = j.data?.series || [];
          return series.reduce(
            (a: { current: number; previous: number }, s) => ({
              current: a.current + (Number(s.current) || 0),
              previous: a.previous + (Number(s.previous) || 0),
            }),
            { current: 0, previous: 0 }
          );
        };
        const recv = sumSeries(jv as Parameters<typeof sumSeries>[0]);
        const del = sumSeries(jd as Parameters<typeof sumSeries>[0]);
        const jvt = jv as Parameters<typeof sumSeries>[0];
        const note =
          jvt.data?.meta?.periodNote ||
          jvt.meta?.periodNote ||
          "";

        setStats({
          receivingTons: recv.current,
          deliveryTons: del.current,
          receivingPrev: recv.previous,
          deliveryPrev: del.previous,
          plans: (j3.meta as { total?: number } | undefined)?.total ?? 0,
          payables: (j4.data as { summary?: unknown[] } | undefined)?.summary?.length ?? 0,
          periodNote: note,
        });
      } catch {
        setFailed(["recv", "del", "plans", "payables"]);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [router, reloadKey]);

  if (!allowed) {
    return (
      <div className="text-center py-16 text-slate-400 text-sm">Đang chuyển hướng…</div>
    );
  }

  const cards = [
    {
      label: "Thực nhận YTD (tấn)",
      value: failed.includes("recv") ? "—" : fmt(stats.receivingTons),
      sub: failed.includes("recv") ? "Chưa tải được" : `Cùng kỳ trước: ${fmt(stats.receivingPrev)}`,
      href: "/reports/receiving",
      color: "from-blue-500 to-blue-600",
    },
    {
      label: "Thực giao YTD (tấn)",
      value: failed.includes("del") ? "—" : fmt(stats.deliveryTons),
      sub: failed.includes("del") ? "Chưa tải được" : `Cùng kỳ trước: ${fmt(stats.deliveryPrev)}`,
      href: "/reports/thuc-giao",
      color: "from-emerald-500 to-emerald-600",
    },
    {
      label: "Kế hoạch SL",
      value: failed.includes("plans") ? "—" : String(stats.plans),
      sub: "Chương trình đang có",
      href: "/plans",
      color: "from-violet-500 to-violet-600",
    },
    {
      label: "Công nợ NCC",
      value: failed.includes("payables") ? "—" : String(stats.payables),
      sub: "Số nhà cung cấp",
      href: "/payables",
      color: "from-amber-500 to-amber-600",
    },
  ];

  return (
    <div className="space-y-5 max-w-full">
      <div>
        <h2 className="text-xl font-bold text-slate-800">Tổng quan</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Admin / Manager ·{" "}
          {stats.periodNote || "Sản lượng từ đầu năm đến hôm qua"}
        </p>
      </div>

      {!loading && failed.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 flex items-center justify-between gap-3"
        >
          <span>
            Một số số liệu chưa tải được (hiển thị “—”, không phải 0). Vui lòng thử lại.
          </span>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 font-semibold hover:bg-amber-100 shrink-0"
          >
            Thử lại
          </button>
        </div>
      )}

      {loading ? (
        <div className="text-slate-400 text-sm py-6">Đang tải số liệu…</div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {cards.map((c) => (
            <Link
              key={c.label}
              href={c.href}
              className="rounded-xl p-4 text-white shadow-sm bg-gradient-to-br hover:opacity-95 transition"
              style={{}}
            >
              <div className={`rounded-xl p-4 bg-gradient-to-br ${c.color} h-full`}>
                <div className="text-[11px] font-medium opacity-90">{c.label}</div>
                <div className="text-2xl font-bold mt-1 tabular-nums">{c.value}</div>
                <div className="text-[10px] mt-1 opacity-80">{c.sub}</div>
              </div>
            </Link>
          ))}
        </div>
      )}

      <VolumeCompareChart />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Link
          href="/orders"
          className="bg-white border border-slate-200 rounded-xl p-4 hover:border-blue-300 shadow-sm"
        >
          <div className="font-semibold text-slate-800 text-sm">Đơn hàng</div>
          <div className="text-xs text-slate-500 mt-1">Quản lý đặt hàng NCC</div>
        </Link>
        <Link
          href="/details"
          className="bg-white border border-slate-200 rounded-xl p-4 hover:border-blue-300 shadow-sm"
        >
          <div className="font-semibold text-slate-800 text-sm">Chi tiết xe</div>
          <div className="text-xs text-slate-500 mt-1">Nhận hàng / trạng thái</div>
        </Link>
        <Link
          href="/deliveries"
          className="bg-white border border-slate-200 rounded-xl p-4 hover:border-blue-300 shadow-sm"
        >
          <div className="font-semibold text-slate-800 text-sm">Giao hàng</div>
          <div className="text-xs text-slate-500 mt-1">Thực giao khách</div>
        </Link>
      </div>
    </div>
  );
}
