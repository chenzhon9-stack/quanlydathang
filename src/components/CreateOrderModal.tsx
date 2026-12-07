"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { MasterPicker } from "@/components/MasterPicker";
import { DecimalInput, parseDecimalVN, formatDecimalVN } from "@/components/DecimalInput";
import { apiPost } from "@/components/ActionPrompt";
import { stepErrorMsg, parseTyleChiahet } from "@/lib/business-rules";
import { fetchJson } from "@/lib/fetch-json";
import {
  defaultPlanKhFromPhanLoai,
  isAcghangBufferKh,
  phanLoaiFromMasterRaw,
} from "@/lib/default-plan-kh";
import { useModalFocusTrap } from "@/lib/use-modal-focus-trap";

/** datetime-local value from Date (local) — đủ giây (parity GAS / MaDon HHmmss) */
function toDatetimeLocalValue(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * ISO-ish local string for API: yyyy-MM-ddTHH:mm:ss
 * Browser datetime-local thường chỉ trả HH:mm — không gắn :00 cố định (dễ trùng MaDon),
 * mà lấy giây hiện tại lúc bấm Lưu (gần parity GAS _nowHcm_).
 */
function toApiDateTime(local: string): string {
  if (!local) return "";
  const s = String(local).trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(s)) return s.slice(0, 19);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${s}:${pad(new Date().getSeconds())}`;
  }
  return s;
}

type DeliveryRow = {
  key: string;
  customerId: string;
  customerName: string;
  plannedQty: string;
};

type DetailRow = {
  key: string;
  transportTypeId: string;
  transportTypeName: string;
  canChonDvt: boolean;
  carrierId: string;
  carrierName: string;
  vehicleId: string;
  vehicleName: string;
  productId: string;
  productName: string;
  /** TyleChiahet từ DM_HangHoa — validate KH giao / nhận */
  tyleChiahet: number;
  regionId: string;
  regionName: string;
  note: string;
  deliveries: DeliveryRow[];
};

/** Fallback khi chưa chọn HH — sau khi chọn HH sẽ map Bao→acghangB / Rời→acghangR */
const DEFAULT_PLAN_KH_ID = "acghang";
const DEFAULT_PLAN_KH_NAME = "acghang";

function emptyDelivery(prev?: DeliveryRow): DeliveryRow {
  return {
    key: `d-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    // Dòng đầu: mặc định acghang; dòng thêm: kế thừa MaKh dòng trước
    customerId: prev?.customerId || DEFAULT_PLAN_KH_ID,
    customerName: prev?.customerName || DEFAULT_PLAN_KH_NAME,
    plannedQty: "",
  };
}

function emptyDetail(): DetailRow {
  return {
    key: `ct-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    transportTypeId: "",
    transportTypeName: "",
    canChonDvt: false,
    carrierId: "",
    carrierName: "",
    vehicleId: "",
    vehicleName: "",
    productId: "",
    productName: "",
    tyleChiahet: 0,
    regionId: "",
    regionName: "",
    note: "",
    deliveries: [emptyDelivery()],
  };
}

function needsDvt(maHtvt: string, canChon: boolean): boolean {
  const c = String(maHtvt || "").toUpperCase();
  return canChon || c === "THUE_NGOAI" || c.includes("THUE");
}

type Props = {
  open: boolean;
  onClose: () => void;
  onCreated?: (orderId: string) => void;
};

export function CreateOrderModal({ open, onClose, onCreated }: Props) {
  const [supplierId, setSupplierId] = useState("");
  const [supplierName, setSupplierName] = useState("");
  const [orderDateTime, setOrderDateTime] = useState(toDatetimeLocalValue());
  const [details, setDetails] = useState<DetailRow[]>([emptyDetail()]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(open, panelRef);

  // Mỗi lần mở modal: reset form + dòng KH mặc định acghang
  useEffect(() => {
    if (!open) return;
    setSupplierId("");
    setSupplierName("");
    setOrderDateTime(toDatetimeLocalValue());
    setDetails([emptyDetail()]);
    setBusy(false);
    setErr(null);
    let cancelled = false;
    (async () => {
      try {
        // Chỉ điền sẵn KH mặc định cho dòng giao đầu; lỗi tải → bỏ qua (có log), người dùng tự chọn KH.
        const res = await fetchJson<unknown>("/api/v1/masters?type=KH");
        if (!res.ok) {
          console.warn("[CreateOrder] không tải được KH mặc định:", res.failure.message);
          return;
        }
        const json = { data: res.data } as { data?: unknown };
        const items = ((json.data as { items?: unknown[] } | undefined)?.items ||
          json.data ||
          []) as Array<{
          id?: string;
          name?: string;
          MaKh?: string;
          TenKhachhang?: string;
        }>;
        const hit = items.find(
          (x) =>
            String(x.id || x.MaKh || "").toLowerCase() === DEFAULT_PLAN_KH_ID
        );
        if (!hit || cancelled) return;
        const ten = String(
          hit.name || hit.TenKhachhang || DEFAULT_PLAN_KH_NAME
        ).trim();
        setDetails((rows) =>
          rows.map((d) => ({
            ...d,
            deliveries: d.deliveries.map((g, i) =>
              i === 0 &&
              (!g.customerId || g.customerId === DEFAULT_PLAN_KH_ID)
                ? {
                    ...g,
                    customerId: DEFAULT_PLAN_KH_ID,
                    customerName: ten || DEFAULT_PLAN_KH_NAME,
                  }
                : g
            ),
          }))
        );
      } catch {
        /* giữ acghang */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  // submit + keyboard effect phải đứng TRƯỚC early return (tránh React #310)
  async function submit() {
    setErr(null);
    if (!supplierId) {
      setErr("Chọn nhà cung cấp");
      return;
    }
    if (!details.length) {
      setErr("Thêm ít nhất 1 xe");
      return;
    }
    if (details.length > 6) {
      setErr("Tối đa 6 xe / đơn");
      return;
    }
    // Không trùng (xe + hàng + khu vực) — cùng xe/hàng được nếu khác KV/công trình
    const pairSeen = new Set<string>();
    for (const d of details) {
      const vid = String(d.vehicleId || "").trim().toUpperCase();
      const pid = String(d.productId || "").trim().toUpperCase();
      const rid = String(d.regionId || "").trim().toUpperCase();
      if (vid && pid && rid) {
        const pair = `${vid}|${pid}|${rid}`;
        if (pairSeen.has(pair)) {
          setErr(
            `Trùng xe + hàng + khu vực trong đơn: ${d.vehicleName || d.vehicleId} / ${d.productName || d.productId} / ${d.regionName || d.regionId}`
          );
          return;
        }
        pairSeen.add(pair);
      }
    }

    for (const d of details) {
      if (!d.transportTypeId) {
        setErr("Chọn hình thức vận tải trước khi chọn xe");
        return;
      }
      if (needsDvt(d.transportTypeId, d.canChonDvt) && !d.carrierId) {
        setErr("Hình thức thuê ngoài — bắt buộc chọn đơn vị vận tải");
        return;
      }
      if (!d.vehicleId || !d.productId || !d.regionId) {
        setErr("Thiếu xe / hàng hóa / khu vực");
        return;
      }
      for (const g of d.deliveries) {
        if (!g.customerId || parseDecimalVN(g.plannedQty) <= 0) {
          setErr("Mỗi dòng KH giao cần khách hàng và SL > 0");
          return;
        }
        const qty = parseDecimalVN(g.plannedQty);
        const stepMsg = stepErrorMsg(
          d.productName || d.productId,
          qty,
          d.tyleChiahet
        );
        if (stepMsg) {
          setErr(stepMsg);
          return;
        }
      }
    }

    setBusy(true);
    try {
      const body = {
        supplierId,
        orderDate: toApiDateTime(orderDateTime),
        year: Number(orderDateTime.slice(0, 4)),
        details: details.map((d) => ({
          vehicleId: d.vehicleId,
          productId: d.productId,
          regionId: d.regionId,
          note: d.note,
          transportTypeId: d.transportTypeId || undefined,
          transportTypeName: d.transportTypeName || undefined,
          carrierId: d.carrierId || undefined,
          deliveries: d.deliveries.map((g) => ({
            customerId: g.customerId,
            customerDetail: "", // ChitietKh không dùng (không ghi TenKH)
            plannedQty: parseDecimalVN(g.plannedQty),
          })),
        })),
      };
      const json = await apiPost("/api/v1/orders", body);
      if (!json.success) {
        throw new Error(json.error?.message || "Lỗi tạo đơn");
      }
      const orderId = (json.data as { orderId?: string })?.orderId || "";
      onCreated?.(orderId);
      onClose();
      setSupplierId("");
      setSupplierName("");
      setDetails([emptyDetail()]);
      setOrderDateTime(toDatetimeLocalValue());
    } catch (e: unknown) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** P0/P1: Shift+S / Ctrl+Enter = lưu; Ctrl+D = copy khối xe cuối */
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        onClose();
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      // Ctrl+D — copy khối xe cuối (chỉ nhập liệu, không đổi rule)
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        (e.key === "d" || e.key === "D")
      ) {
        e.preventDefault();
        setDetails((rows) => {
          if (rows.length >= 6 || !rows.length) return rows;
          const src = rows[rows.length - 1]!;
          const uid = () =>
            `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          const cloned: DetailRow = {
            key: `ct-${uid()}`,
            transportTypeId: src.transportTypeId,
            transportTypeName: src.transportTypeName,
            canChonDvt: src.canChonDvt,
            carrierId: src.carrierId,
            carrierName: src.carrierName,
            vehicleId: src.vehicleId,
            vehicleName: src.vehicleName,
            productId: src.productId,
            productName: src.productName,
            tyleChiahet: src.tyleChiahet,
            regionId: src.regionId,
            regionName: src.regionName,
            note: src.note,
            deliveries: (src.deliveries.length
              ? src.deliveries
              : [emptyDelivery()]
            ).map((g) => ({
              key: `d-${uid()}`,
              customerId: g.customerId,
              customerName: g.customerName,
              plannedQty: g.plannedQty,
            })),
          };
          return [...rows, cloned];
        });
        return;
      }
      if (busy) return;
      const isShiftS =
        e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.key === "S" || e.key === "s");
      const isCtrlEnter = e.key === "Enter" && (e.ctrlKey || e.metaKey);
      if (isShiftS || isCtrlEnter) {
        e.preventDefault();
        void submit();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose, details, supplierId, orderDateTime]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-3"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-order-title"
        className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col border border-slate-200 outline-none"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <h3 id="create-order-title" className="font-bold text-slate-800">
            + Tạo đơn hàng mới
          </h3>
          <button
            type="button"
            onClick={() => !busy && onClose()}
            className="text-xl text-slate-400"
          >
            ×
          </button>
        </div>

        <div className="p-4 overflow-y-auto flex-1 space-y-4">
          <div>
            <div className="text-[12px] font-bold text-slate-600 mb-1">
              Ngày đặt hàng
            </div>
            <input
              type="datetime-local"
              step="1"
              value={orderDateTime}
              onChange={(e) => setOrderDateTime(e.target.value)}
              className="w-full px-3 py-2.5 rounded-lg border text-sm"
            />
          </div>

          <div>
            <div className="text-[12px] font-bold text-slate-600 mb-1">
              Nhà cung cấp *
            </div>
            <MasterPicker
              type="NCC"
		autoFocus
              value={supplierId}
              displayName={supplierName}
              disabled={details.some((d) => !!d.productId)}
              placeholder={
                details.some((d) => !!d.productId)
                  ? "Đã chọn hàng — không đổi NCC"
                  : "Bấm chọn NCC…"
              }
              onChange={(id, name) => {
                // Chỉ cho đổi khi chưa gắn hàng hóa nào
                if (details.some((d) => !!d.productId)) return;
                setSupplierId(id);
                setSupplierName(name);
                // đổi NCC → clear HH đã chọn (phòng hờ)
                setDetails((rows) =>
                  rows.map((x) => ({
                    ...x,
                    productId: "",
                    productName: "",
                  }))
                );
              }}
            />
            {details.some((d) => !!d.productId) && (
              <p className="text-[11px] text-amber-700 mt-1">
                Đã chọn hàng hóa — không thể đổi nhà cung cấp (hàng thuộc NCC).
              </p>
            )}
          </div>

          {details.map((d, di) => {
            const needCarrier = needsDvt(d.transportTypeId, d.canChonDvt);
            const xeDisabled = !d.transportTypeId || (needCarrier && !d.carrierId);
            return (
              <div
                key={d.key}
                className="border border-slate-200 rounded-xl p-3 space-y-2 bg-slate-50/50"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-xs font-bold text-slate-700">
                    Chọn — Hình thức VT; Xe &amp; Hàng; Khách hàng #{di + 1}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      title="Tạo khối xe mới copy đầy đủ từ khối này (V21 copyOrderBlock)"
                      disabled={details.length >= 6}
                      className="px-2 py-1 text-[11px] font-semibold rounded-lg bg-sky-50 text-sky-700 border border-sky-200 hover:bg-sky-100 disabled:opacity-40 disabled:pointer-events-none"
                      onClick={() => {
                        setDetails((rows) => {
                          if (rows.length >= 6) return rows;
                          const src = rows[di];
                          if (!src) return rows;
                          const uid = () =>
                            `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                          const cloned: DetailRow = {
                            key: `ct-${uid()}`,
                            transportTypeId: src.transportTypeId,
                            transportTypeName: src.transportTypeName,
                            canChonDvt: src.canChonDvt,
                            carrierId: src.carrierId,
                            carrierName: src.carrierName,
                            vehicleId: src.vehicleId,
                            vehicleName: src.vehicleName,
                            productId: src.productId,
                            productName: src.productName,
                            tyleChiahet: src.tyleChiahet,
                            regionId: src.regionId,
                            regionName: src.regionName,
                            note: src.note,
                            deliveries: (src.deliveries.length
                              ? src.deliveries
                              : [
                                  {
                                    key: "",
                                    customerId: "",
                                    customerName: "",
                                    plannedQty: "",
                                  },
                                ]
                            ).map((g) => ({
                              key: `d-${uid()}`,
                              customerId: g.customerId,
                              customerName: g.customerName,
                              plannedQty: g.plannedQty,
                            })),
                          };
                          // Chèn ngay sau khối nguồn (V21 addDetailBlock)
                          const next = [...rows];
                          next.splice(di + 1, 0, cloned);
                          return next;
                        });
                      }}
                    >
                      📋 Copy khối xe
                    </button>
                    {details.length > 1 && (
                      <button
                        type="button"
                        className="w-7 h-7 rounded-lg bg-red-50 text-red-600 border border-red-200 font-bold"
                        onClick={() =>
                          setDetails((rows) => rows.filter((_, i) => i !== di))
                        }
                      >
                        ×
                      </button>
                    )}
                  </div>
                </div>

                {/* V21 layout:
                    Hàng 1: Hình thức VT | Đơn vị VT (cùng dòng)
                    Hàng 2: Biển số xe (full)
                    Hàng 3: Hàng hóa | Khu vực/Công trình
                    Hàng 4: Ghi chú (full)
                 */}
                <div
                  className={`grid grid-cols-1 gap-2 ${
                    needCarrier ? "sm:grid-cols-2" : ""
                  }`}
                >
                  <div>
                    <div className="text-[10px] text-slate-500 mb-0.5">
                      Hình thức VT *
                    </div>
                    <MasterPicker
                      type="HTVT"
                      value={d.transportTypeId}
                      displayName={d.transportTypeName}
                      onChange={(id, name, raw) => {
                        const can =
                          String(raw?.CanChonDVT || raw?.CanChonDvt || "")
                            .toLowerCase()
                            .match(/^(true|1|yes|có|co)$/) != null ||
                          String(id).toUpperCase().includes("THUE");
                        setDetails((rows) =>
                          rows.map((x, i) =>
                            i === di
                              ? {
                                  ...x,
                                  transportTypeId: id,
                                  transportTypeName: name,
                                  canChonDvt: !!can,
                                  carrierId: "",
                                  carrierName: "",
                                  vehicleId: "",
                                  vehicleName: "",
                                }
                              : x
                          )
                        );
                      }}
                    />
                  </div>
                  {needCarrier && (
                    <div>
                      <div className="text-[10px] text-slate-500 mb-0.5">
                        Đơn vị VT *
                      </div>
                      <MasterPicker
                        type="DVT"
                        value={d.carrierId}
                        displayName={d.carrierName}
                        onChange={(id, name) =>
                          setDetails((rows) =>
                            rows.map((x, i) =>
                              i === di
                                ? {
                                    ...x,
                                    carrierId: id,
                                    carrierName: name,
                                    vehicleId: "",
                                    vehicleName: "",
                                  }
                                : x
                            )
                          )
                        }
                      />
                    </div>
                  )}
                </div>

                <div>
                  <div className="text-[10px] text-slate-500 mb-0.5">
                    Biển số xe *
                  </div>
                  <MasterPicker
                    type="XE"
                    value={d.vehicleId}
                    displayName={d.vehicleName}
                    disabled={xeDisabled}
                    htvtId={d.transportTypeId || undefined}
                    htvtName={d.transportTypeName || undefined}
                    dvtId={needCarrier ? d.carrierId || undefined : undefined}
                    dvtName={needCarrier ? d.carrierName || undefined : undefined}
                    placeholder={
                      xeDisabled
                        ? needCarrier
                          ? "Chọn HTVT và ĐVT trước…"
                          : "Chọn hình thức VT trước…"
                        : "Chọn xe…"
                    }
                    onChange={(id, name) =>
                      setDetails((rows) =>
                        rows.map((x, i) =>
                          i === di
                            ? { ...x, vehicleId: id, vehicleName: name }
                            : x
                        )
                      )
                    }
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10px] text-slate-500 mb-0.5">
                      Hàng hóa *
                    </div>
                    <MasterPicker
                      type="HH"
                      value={d.productId}
                      displayName={d.productName}
                      supplierId={supplierId}
                      placeholder={
                        supplierId ? "Chọn hàng theo NCC…" : "Chọn NCC trước…"
                      }
                      disabled={!supplierId}
                      onChange={(id, name, raw) => {
                        const defKh = defaultPlanKhFromPhanLoai(
                          phanLoaiFromMasterRaw(raw)
                        );
                        setDetails((rows) =>
                          rows.map((x, i) => {
                            if (i !== di) return x;
                            return {
                              ...x,
                              productId: id,
                              productName: name,
                              tyleChiahet: parseTyleChiahet(raw),
                              // Chỉ ghi đè dòng KH buffer (acghang / B / R / trống)
                              deliveries: x.deliveries.map((g, gi) =>
                                gi === 0 && isAcghangBufferKh(g.customerId)
                                  ? {
                                      ...g,
                                      customerId: defKh.id,
                                      customerName: defKh.name,
                                    }
                                  : g
                              ),
                            };
                          })
                        );
                      }}
                    />
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 mb-0.5">
                      Khu vực/Công trình *
                    </div>
                    <MasterPicker
                      type="KV"
                      value={d.regionId}
                      displayName={d.regionName}
                      placeholder="Chọn khu vực…"
                      onChange={(id, name) =>
                        setDetails((rows) =>
                          rows.map((x, i) =>
                            i === di
                              ? { ...x, regionId: id, regionName: name }
                              : x
                          )
                        )
                      }
                    />
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-slate-500 mb-0.5">Ghi chú</div>
                  <input
                    value={d.note}
                    onChange={(e) =>
                      setDetails((rows) =>
                        rows.map((x, i) =>
                          i === di ? { ...x, note: e.target.value } : x
                        )
                      )
                    }
                    className="w-full px-3 py-2 rounded-lg border text-sm"
                  />
                </div>

                <div className="text-[10px] font-semibold text-slate-500 uppercase">
                  Kế hoạch giao
                </div>
                {d.deliveries.map((g, gi) => {
                  const qtyNum = parseDecimalVN(g.plannedQty);
                  const stepMsg =
                    g.plannedQty.trim() !== "" && qtyNum > 0
                      ? stepErrorMsg(
                          d.productName || d.productId,
                          qtyNum,
                          d.tyleChiahet
                        )
                      : null;
                  return (
                  <div key={g.key} className="space-y-1">
                    <div className="grid grid-cols-1 sm:grid-cols-[2fr_1fr_auto] gap-2 items-start">
                      <MasterPicker
                        type="KH"
                        value={g.customerId}
                        displayName={g.customerName}
                        placeholder="Chọn khách hàng…"
                        onChange={(id, name) =>
                          setDetails((rows) =>
                            rows.map((x, i) =>
                              i === di
                                ? {
                                    ...x,
                                    deliveries: x.deliveries.map((dd, j) =>
                                      j === gi
                                        ? {
                                            ...dd,
                                            customerId: id,
                                            customerName: name,
                                          }
                                        : dd
                                    ),
                                  }
                                : x
                            )
                          )
                        }
                      />
                      <div>
                        <DecimalInput
                          value={g.plannedQty}
                          placeholder="KH giao"
                          className={
                            stepMsg
                              ? "border-red-400 bg-red-50 focus:ring-red-300"
                              : undefined
                          }
                          onValueChange={(display) =>
                            setDetails((rows) =>
                              rows.map((x, i) =>
                                i === di
                                  ? {
                                      ...x,
                                      deliveries: x.deliveries.map((dd, j) =>
                                        j === gi
                                          ? { ...dd, plannedQty: display }
                                          : dd
                                      ),
                                    }
                                  : x
                              )
                            )
                          }
                        />
                      </div>
                      <button
                        type="button"
                        title="Xóa dòng KH"
                        disabled={d.deliveries.length <= 1}
                        onClick={() =>
                          setDetails((rows) =>
                            rows.map((x, i) =>
                              i === di
                                ? {
                                    ...x,
                                    deliveries: x.deliveries.filter(
                                      (_, j) => j !== gi
                                    ),
                                  }
                                : x
                            )
                          )
                        }
                        className="w-8 h-8 rounded-lg bg-red-500 text-white font-bold disabled:opacity-30"
                      >
                        −
                      </button>
                    </div>
                    {stepMsg && (
                      <p className="text-[11px] text-red-600 font-medium leading-snug sm:pl-0">
                        {stepMsg}
                      </p>
                    )}
                  </div>
                  );
                })}
                <button
                  type="button"
                  className="text-xs font-semibold text-sky-600"
                  onClick={() =>
                    setDetails((rows) =>
                      rows.map((x, i) => {
                        if (i !== di) return x;
                        const last = x.deliveries[x.deliveries.length - 1];
                        return {
                          ...x,
                          deliveries: [...x.deliveries, emptyDelivery(last)],
                        };
                      })
                    )
                  }
                >
                  + Thêm khách kế hoạch
                </button>
              </div>
            );
          })}

          {details.length < 6 && (
            <button
              type="button"
              onClick={() => setDetails((rows) => [...rows, emptyDetail()])}
              className="text-sm font-semibold text-sky-600"
            >
              + Thêm xe/Hàng hóa
            </button>
          )}
        </div>

        <div className="px-4 py-3 border-t space-y-2">
          {err && (
            <div
              role="alert"
              className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 font-medium"
            >
              {err}
            </div>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={submit}
            title="Shift+S hoặc Ctrl+Enter — lưu · Ctrl+D — copy khối xe cuối"
            className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-bold text-sm disabled:opacity-50"
          >
            {busy ? "Đang tạo…" : "LƯU TẤT CẢ"}
            {!busy && (
              <span className="ml-2 text-[11px] font-semibold opacity-80">
                ⇧S
              </span>
            )}
          </button>
          <p className="text-[10px] text-slate-500 text-center">
            ⇧S / Ctrl+Enter lưu · Ctrl+D copy khối xe · Enter trong picker =
            chọn
          </p>
        </div>
      </div>
    </div>
  );
}
