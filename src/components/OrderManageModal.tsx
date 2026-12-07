"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MasterPicker } from "@/components/MasterPicker";
import { DecimalInput, parseDecimalVN, formatDecimalVN } from "@/components/DecimalInput";
import { apiPost } from "@/components/ActionPrompt";
import { stepErrorMsg, parseTyleChiahet } from "@/lib/business-rules";
import {
  defaultPlanKhFromPhanLoai,
  isAcghangBufferKh,
  phanLoaiFromMasterRaw,
} from "@/lib/default-plan-kh";
import { useModalFocusTrap } from "@/lib/use-modal-focus-trap";
import { fetchJson } from "@/lib/fetch-json";
import type { Order, OrderDetail, Delivery } from "@/types";

type GhRow = {
  key: string;
  idGh: string;
  isNew: boolean;
  customerId: string;
  customerName: string;
  customerDetail: string;
  /** V21: chỉ hiện ô Chi tiết KH khi DM_KhachHang.YeuCauChitiet = true */
  requireCustomerDetail: boolean;
  plannedQty: string;
  actualQty: number;
};

function parseYeuCauChitiet(raw?: Record<string, string>): boolean {
  if (!raw) return false;
  const v =
    raw.YeuCauChitiet ??
    raw.YeuCauChiTiet ??
    raw.yeuCauChitiet ??
    "";
  const s = String(v).trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes" || s === "có" || s === "co";
}

type Block = {
  key: string;
  detailId: string;
  isNew: boolean;
  status: string;
  transportTypeId: string;
  transportTypeName: string;
  canChonDvt: boolean;
  carrierId: string;
  carrierName: string;
  vehicleId: string;
  vehicleName: string;
  productId: string;
  productName: string;
  /** TyleChiahet từ DM_HangHoa */
  tyleChiahet: number;
  regionId: string;
  regionName: string;
  note: string;
  actualReceived: number;
  deliveries: GhRow[];
};

function needsDvt(maHtvt: string, canChon: boolean) {
  const c = String(maHtvt || "").toUpperCase();
  return canChon || c === "THUE_NGOAI" || c.includes("THUE");
}

const DEFAULT_PLAN_KH_ID = "acghang";
const DEFAULT_PLAN_KH_NAME = "acghang";

function emptyGh(prev?: GhRow): GhRow {
  return {
    key: `gh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    idGh: "",
    isNew: true,
    // Dòng đầu: acghang; dòng thêm: kế thừa MaKh trước
    customerId: prev?.customerId || DEFAULT_PLAN_KH_ID,
    customerName: prev?.customerName || DEFAULT_PLAN_KH_NAME,
    customerDetail: "",
    requireCustomerDetail: prev?.requireCustomerDetail || false,
    plannedQty: "",
    actualQty: 0,
  };
}

function emptyBlock(): Block {
  return {
    key: `b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    detailId: "",
    isNew: true,
    status: "Mới tạo",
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
    actualReceived: 0,
    deliveries: [emptyGh()],
  };
}

type Props = {
  orderId: string | null;
  year?: number;
  onClose: () => void;
  onSaved?: () => void;
};

export function OrderManageModal({
  orderId,
  year = new Date().getFullYear(),
  onClose,
  onSaved,
}: Props) {
  const [order, setOrder] = useState<Order | null>(null);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  /**
   * Lỗi TẢI dữ liệu (khác lỗi lưu `err`): khi có, KHÔNG được cho sửa/lưu.
   * savePlan xóa mềm giao hàng cũ không có trong `rows`; coi lỗi tải là "rỗng" rồi Lưu sẽ làm mất kế hoạch giao.
   */
  const [loadError, setLoadError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(!!orderId, panelRef);

  const load = useCallback(async () => {
    if (!orderId) return;
    // Tránh flash dữ liệu đơn trước khi API xong
    setOrder(null);
    setBlocks([]);
    setLoading(true);
    setErr(null);
    setLoadError(null);
    setBusy(false);
    try {
      const qs = `year=${year}`;
      // Lọc giao hàng THEO ĐƠN ở server (trước đây lấy trang 1 của cả năm rồi gom ở client:
      // đơn nằm ngoài 200 dòng đầu sẽ hiện kế hoạch giao trống dù không lỗi).
      const oid = encodeURIComponent(orderId);
      const [ro, rd, rg] = await Promise.all([
        fetchJson<Order>(`/api/v1/orders/${oid}?${qs}`),
        fetchJson<unknown>(
          `/api/v1/order-details?orderId=${oid}&${qs}&pageSize=100`
        ),
        fetchJson<unknown>(
          `/api/v1/deliveries?orderId=${oid}&year=${year}&pageSize=500`
        ),
      ]);
      // Bất kỳ phần nào tải lỗi → KHÔNG dựng form sửa (không coi lỗi là "rỗng").
      if (!ro.ok) {
        setLoadError(ro.failure.message);
        return;
      }
      if (!rd.ok) {
        setLoadError(rd.failure.message);
        return;
      }
      if (!rg.ok) {
        setLoadError(rg.failure.message);
        return;
      }
      if ((rg.data as { hasMore?: boolean } | undefined)?.hasMore) {
        setLoadError(
          "Danh sách giao hàng của đơn chưa tải đủ. Vui lòng thử lại hoặc liên hệ quản trị."
        );
        return;
      }
      const o = ro.data as Order;
      setOrder(o);
      const details: OrderDetail[] = Array.isArray(rd.data)
        ? (rd.data as OrderDetail[])
        : (rd.data as { items?: OrderDetail[] } | undefined)?.items || [];
      const allGh: Delivery[] = Array.isArray(rg.data)
        ? (rg.data as Delivery[])
        : (rg.data as { items?: Delivery[] } | undefined)?.items || [];
      const byCt = new Map<string, Delivery[]>();
      for (const g of allGh) {
        const id = String(g.detailId || "");
        if (!id) continue;
        if (!byCt.has(id)) byCt.set(id, []);
        byCt.get(id)!.push(g);
      }

      let mapped: Block[] = details
        .filter((d) => {
          const s = String(d.status || "");
          return !s.includes("Xóa");
        })
        .map((d) => {
          const ghs = byCt.get(d.detailId) || [];
          const activeGh = ghs.filter((g) => !g.deleted);
          return {
            key: d.detailId,
            detailId: d.detailId,
            isNew: false,
            status: String(d.status || ""),
            transportTypeId:
              (d as { transportTypeId?: string }).transportTypeId || "",
            transportTypeName:
              (d as { transportTypeName?: string }).transportTypeName || "",
            canChonDvt:
              String(
                (d as { transportTypeId?: string }).transportTypeId || ""
              )
                .toUpperCase()
                .includes("THUE") || false,
            carrierId:
              (d as { carrierId?: string }).carrierId || "",
            carrierName:
              (d as { carrierName?: string }).carrierName ||
              (d as { carrierId?: string }).carrierId ||
              "",
            vehicleId: d.vehicleId || "",
            vehicleName: d.vehiclePlate || d.vehicleId || "",
            productId: d.productId || "",
            productName: d.productName || d.productId || "",
            // Enrich từ listDetails (DetailService.hhMeta)
            tyleChiahet: Number(d.tyleChiahet) || 0,
            regionId: d.regionId || "",
            regionName: d.regionName || d.regionId || "",
            note: d.note || "",
            actualReceived: Number(d.actualReceived) || 0,
            deliveries:
              activeGh.length > 0
                ? activeGh.map((g) => ({
                    key: g.deliveryId,
                    idGh: g.deliveryId,
                    isNew: false,
                    customerId: g.customerId || "",
                    customerName: g.customerName || g.customerId || "",
                    customerDetail: g.customerDetail || "",
                    // Load: hiện ô nếu đã có ChitietKh; khi chọn lại KH sẽ lấy YeuCauChitiet
                    requireCustomerDetail: Boolean(
                      String(g.customerDetail || "").trim()
                    ),
                    plannedQty: formatDecimalVN(g.plannedQty ?? ""),
                    actualQty: Number(g.actualQty) || 0,
                  }))
                : [emptyGh()],
          };
        });

      // Backup: nếu list chưa có tyleChiahet → load master HH (type=HH → items)
      if (mapped.some((b) => b.productId && !(b.tyleChiahet > 0))) {
        try {
          const rh = await fetchJson<{
            items?: Record<string, string>[];
            HH?: Record<string, string>[];
          }>("/api/v1/masters?type=HH");
          if (!rh.ok) {
            // Chỉ là gợi ý bước chia hết ở client (server luôn kiểm lại) → bỏ qua, có log.
            console.warn("[OrderManage] không tải được HH (tyleChiahet):", rh.failure.message);
          }
          const hhList: Record<string, string>[] = rh.ok
            ? rh.data?.items || rh.data?.HH || []
            : [];
          const byMa: Record<string, number> = {};
          for (const r of hhList) {
            const id = String(r.MaHH || r.MaHh || "").trim();
            if (!id) continue;
            const step = parseTyleChiahet(r);
            if (step > 0) {
              byMa[id] = step;
              byMa[id.toUpperCase()] = step;
            }
          }
          mapped = mapped.map((b) => {
            if (b.tyleChiahet > 0) return b;
            const step =
              byMa[b.productId] || byMa[String(b.productId).toUpperCase()] || 0;
            return step > 0 ? { ...b, tyleChiahet: step } : b;
          });
        } catch (e) {
          console.warn("[OrderManage] tyleChiahet:", e);
        }
      }

      setBlocks(mapped.length ? mapped : [emptyBlock()]);
    } catch (e: unknown) {
      // Lỗi bất ngờ khi dựng form → khóa sửa/lưu (blocks có thể đang dở dang)
      setBlocks([]);
      setLoadError((e as Error).message || "Không tải được đơn.");
    } finally {
      setLoading(false);
    }
  }, [orderId, year]);

  useEffect(() => {
    if (!orderId) {
      setOrder(null);
      setBlocks([]);
      setErr(null);
      setLoadError(null);
      setLoading(false);
      return;
    }
    void load();
  }, [load, orderId]);

  const totals = useMemo(() => {
    let plan = 0;
    let recv = 0;
    let del = 0;
    for (const b of blocks) {
      recv += Number(b.actualReceived) || 0;
      for (const g of b.deliveries) {
        plan += parseDecimalVN(g.plannedQty);
        del += Number(g.actualQty) || 0;
      }
    }
    return { plan, recv, del };
  }, [blocks]);

  const editable = useMemo(() => {
    if (!order || loadError) return false;
    // Write-scope: getOrder gắn canWrite — chỉ xem khi false
    if (order.canWrite === false) return false;
    const st = String(order.status || "");
    return (
      st === "NEW" ||
      st.includes("Khởi tạo") ||
      st === "PROCESSING" ||
      st.includes("Đang xử lý")
    );
  }, [order, loadError]);

  async function saveAll() {
    if (!order || !orderId) return;
    if (loadError || loading) return; // chưa tải đủ dữ liệu → không được ghi
    if (order.canWrite === false) {
      setErr("Đơn ngoài phạm vi ghi — chỉ xem, không được lưu.");
      return;
    }
    setErr(null);

    // Trùng xe + hàng + khu vực — cùng xe/hàng được nếu khác KV/công trình
    const pairs = new Set<string>();
    for (const b of blocks) {
      const vid = String(b.vehicleId || "").trim().toUpperCase();
      const pid = String(b.productId || "").trim().toUpperCase();
      const rid = String(b.regionId || "").trim().toUpperCase();
      if (vid && pid && rid) {
        const k = `${vid}|${pid}|${rid}`;
        if (pairs.has(k)) {
          const msg = `Xe "${b.vehicleName || b.vehicleId}", hàng "${b.productName || b.productId}" và khu vực "${b.regionName || b.regionId}" xuất hiện 2 lần`;
          setErr(msg);
          alert("Lỗi: " + msg);
          return;
        }
        pairs.add(k);
      }
      if (!b.vehicleId || !b.productId || !b.regionId) {
        setErr("Mỗi khối xe cần đủ biển số, hàng hóa, khu vực");
        return;
      }
      if (!b.transportTypeId) {
        setErr("Chọn hình thức vận tải cho mỗi xe");
        return;
      }
      // Parity GAS: THUE_NGOAI bắt buộc ĐVT cho cả xe mới và xe cũ khi còn sửa được
      if (needsDvt(b.transportTypeId, b.canChonDvt) && !b.carrierId) {
        setErr("Thuê ngoài — chọn đơn vị vận tải");
        return;
      }
      for (const g of b.deliveries) {
        if (!g.customerId || parseDecimalVN(g.plannedQty) <= 0) {
          setErr("Mỗi dòng KH cần khách và SL đặt > 0");
          return;
        }
        const qty = parseDecimalVN(g.plannedQty);
        const stepMsg = stepErrorMsg(
          b.productName || b.productId,
          qty,
          b.tyleChiahet
        );
        if (stepMsg) {
          setErr(stepMsg);
          alert(stepMsg);
          return;
        }
      }
    }
    if (blocks.length > 6) {
      setErr("Tối đa 6 xe / đơn");
      return;
    }

    setBusy(true);
    try {
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      };

      // 1) Xe mới → POST details
      const news = blocks.filter((b) => b.isNew);
      if (news.length) {
        const body = {
          year,
          details: news.map((d) => ({
            vehicleId: d.vehicleId,
            productId: d.productId,
            regionId: d.regionId,
            note: d.note,
            transportTypeId: d.transportTypeId || undefined,
            transportTypeName: d.transportTypeName || undefined,
            carrierId: d.carrierId || undefined,
            deliveries: d.deliveries.map((g) => ({
              customerId: g.customerId,
              customerDetail: g.customerDetail || "",
              plannedQty: parseDecimalVN(g.plannedQty),
            })),
          })),
        };
        const json = await apiPost(
          `/api/v1/orders/${encodeURIComponent(orderId)}/details`,
          body
        );
        if (!json.success) {
          throw new Error(json.error?.message || "Lỗi thêm xe mới");
        }
      }

      // 2) Xe cũ editable: PATCH detail + PUT plan
      const olds = blocks.filter((b) => !b.isNew);
      for (const b of olds) {
        const st = b.status;
        const canEdit =
          st.includes("Mới") ||
          st.includes("Đặt") ||
          st === "NEW" ||
          st === "ORDERED";
        if (!canEdit) continue;

        const resPatch = await fetch(
          `/api/v1/order-details/${encodeURIComponent(b.detailId)}`,
          {
            method: "PATCH",
            headers,
            body: JSON.stringify({
              year,
              vehicleId: b.vehicleId,
              productId: b.productId,
              regionId: b.regionId,
              note: b.note,
              // Parity GAS updateDetailEdit / saveOrderManager
              transportTypeId: b.transportTypeId || "",
              transportTypeName: b.transportTypeName || "",
              carrierId: b.carrierId || "",
            }),
          }
        );
        const jp = await resPatch.json();
        if (!jp.success) {
          throw new Error(jp.error?.message || "Lỗi cập nhật chi tiết");
        }

        // API plan đọc `rows` (DeliveryEditorModal); giữ alias deliveries để tương thích
        const planRows = b.deliveries.map((g) => ({
          deliveryId: g.isNew || !g.idGh ? undefined : g.idGh,
          customerId: g.customerId,
          customerDetail: g.customerDetail || "",
          plannedQty: parseDecimalVN(g.plannedQty),
        }));
        const resPlan = await fetch(
          `/api/v1/order-details/${encodeURIComponent(b.detailId)}/plan`,
          {
            method: "PUT",
            headers,
            body: JSON.stringify({
              year,
              rows: planRows,
              deliveries: planRows,
            }),
          }
        );
        const jpl = await resPlan.json();
        if (!jpl.success) {
          throw new Error(jpl.error?.message || "Lỗi cập nhật kế hoạch giao");
        }
      }

      onSaved?.();
      alert("Đã lưu thay đổi đơn " + orderId);
      // V21: sau khi lưu thành công → đóng modal quản lý đơn
      onClose();
    } catch (e: unknown) {
      const msg = (e as Error).message || "Lỗi lưu";
      setErr(msg);
      // Hiện rõ lỗi trùng từ server
      if (/trùng|xuất hiện 2/i.test(msg)) alert("Lỗi: " + msg);
    } finally {
      setBusy(false);
    }
  }

  function removeBlock(idx: number) {
    const b = blocks[idx];
    if (!b) return;
    if (b.isNew) {
      setBlocks((rows) => rows.filter((_, i) => i !== idx));
      return;
    }
    // Xe đã lưu: chỉ xóa local nếu user xác nhận hủy qua API
    if (
      !confirm(
        `Xóa/hủy chi tiết ${b.detailId}?\n(Xe đã lưu sẽ gọi API hủy nếu đủ điều kiện)`
      )
    )
      return;
    void (async () => {
      setBusy(true);
      try {
        const json = await apiPost(
          `/api/v1/order-details/${encodeURIComponent(b.detailId)}/cancel`,
          { year }
        );
        if (!json.success) {
          throw new Error(json.error?.message || "Không hủy được");
        }
        setBlocks((rows) => rows.filter((_, i) => i !== idx));
      } catch (e: unknown) {
        setErr((e as Error).message);
      } finally {
        setBusy(false);
      }
    })();
  }

  /** P0/P1: Shift+S / Ctrl+Enter = lưu; Ctrl+D = copy khối xe cuối (chỉ khi editable) */
  useEffect(() => {
    if (!orderId) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        onClose();
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (
        editable &&
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        (e.key === "d" || e.key === "D")
      ) {
        e.preventDefault();
        setBlocks((rows) => {
          if (rows.length >= 6 || !rows.length) return rows;
          const src = rows[rows.length - 1]!;
          const uid = () =>
            `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          const cloned: Block = {
            key: `b-${uid()}`,
            detailId: "",
            isNew: true,
            status: "Mới tạo",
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
            actualReceived: 0,
            deliveries: src.deliveries.map((g) => ({
              key: `gh-${uid()}`,
              idGh: "",
              isNew: true,
              customerId: g.customerId,
              customerName: g.customerName,
              customerDetail: g.customerDetail,
              requireCustomerDetail: g.requireCustomerDetail,
              plannedQty: g.plannedQty,
              actualQty: 0,
            })),
          };
          return [...rows, cloned];
        });
        return;
      }
      if (!editable || busy) return;
      const isShiftS =
        e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.key === "S" || e.key === "s");
      const isCtrlEnter = e.key === "Enter" && (e.ctrlKey || e.metaKey);
      if (isShiftS || isCtrlEnter) {
        e.preventDefault();
        void saveAll();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [orderId, busy, editable, onClose, blocks]);

  if (!orderId) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="manage-order-title"
        className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[94vh] flex flex-col border outline-none"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <h3
            id="manage-order-title"
            className="font-bold text-slate-800 text-sm sm:text-base"
          >
            Quản lý Đơn: {orderId}
          </h3>
          <button
            type="button"
            className="text-xl text-slate-400"
            onClick={() => !busy && onClose()}
          >
            ×
          </button>
        </div>

        {order && (
          <div className="px-4 py-2 border-b bg-slate-50 text-[12px] text-slate-700 flex flex-wrap gap-x-3 gap-y-1 items-center">
            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
              {order.status}
            </span>
            <span>
              <b>NCC:</b> {order.supplierName || order.supplierId}
            </span>
            <span>
              <b>Ngày:</b> {order.orderDate}
            </span>
            <span>
              <b>Tổng KH:</b> {totals.plan.toFixed(2)}
            </span>
            <span>
              <b>Thực nhận:</b> {totals.recv.toFixed(2)}
            </span>
            <span>
              <b>Thực giao:</b> {totals.del.toFixed(2)}
            </span>
          </div>
        )}

        <div className="p-3 overflow-y-auto flex-1 space-y-3">
          {loading && (
            <div className="text-center text-slate-500 py-8">Đang tải…</div>
          )}

          {!loading && loadError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-4 py-4 text-sm text-red-700 space-y-2"
            >
              <div className="font-semibold">
                Không tải được dữ liệu đơn. Chưa thể sửa hoặc lưu.
              </div>
              <div>{loadError}</div>
              <button
                type="button"
                onClick={() => void load()}
                className="px-3 py-1.5 rounded-lg bg-white border border-red-300 font-semibold hover:bg-red-100"
              >
                Thử lại
              </button>
            </div>
          )}

          {!loading &&
            !loadError &&
            blocks.map((b, bi) => {
              const needCarrier = needsDvt(b.transportTypeId, b.canChonDvt);
              // Parity GAS: chưa chọn HTVT / (THUE mà chưa ĐVT) → khóa chọn xe
              const xeDisabled =
                !b.transportTypeId || (needCarrier && !b.carrierId);
              const khSum = b.deliveries.reduce(
                (s, g) => s + parseDecimalVN(g.plannedQty),
                0
              );
              const lockedRecv = b.actualReceived > 0;

              return (
                <div
                  key={b.key}
                  className="border border-slate-200 rounded-xl p-3 space-y-2 bg-slate-50/40 relative"
                >
                  <div className="flex justify-between items-center gap-2">
                    <span className="text-[11px] font-bold text-slate-500">
                      {b.isNew ? "Xe mới (chưa lưu)" : b.detailId} · {b.status}
                    </span>
                    <div className="flex gap-1">
                      {editable && (
                        <button
                          type="button"
                          disabled={blocks.length >= 6}
                          className="px-2 py-1 text-[11px] font-semibold rounded-lg bg-sky-50 text-sky-700 border border-sky-200 disabled:opacity-40"
                          onClick={() => {
                            setBlocks((rows) => {
                              if (rows.length >= 6) return rows;
                              const src = rows[bi];
                              if (!src) return rows;
                              const uid = () =>
                                `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                              const cloned: Block = {
                                key: `b-${uid()}`,
                                detailId: "",
                                isNew: true,
                                status: "Mới tạo",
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
                                actualReceived: 0,
                                deliveries: src.deliveries.map((g) => ({
                                  key: `gh-${uid()}`,
                                  idGh: "",
                                  isNew: true,
                                  customerId: g.customerId,
                                  customerName: g.customerName,
                                  customerDetail: g.customerDetail,
                                  requireCustomerDetail: g.requireCustomerDetail,
                                  plannedQty: g.plannedQty,
                                  actualQty: 0,
                                })),
                              };
                              const next = [...rows];
                              next.splice(bi + 1, 0, cloned);
                              return next;
                            });
                          }}
                        >
                          📋 Copy khối xe
                        </button>
                      )}
                      {editable && (
                        <button
                          type="button"
                          className="w-7 h-7 rounded-lg bg-red-50 text-red-600 border border-red-200 font-bold"
                          title={
                            b.isNew
                              ? "Xóa khối chưa lưu"
                              : "Hủy chi tiết đã lưu"
                          }
                          onClick={() => removeBlock(bi)}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Layout parity tạo đơn V21:
                      HTVT | ĐVT · Xe full · HH | KV · Ghi chú full
                   */}
                  <div
                    className={`grid grid-cols-1 gap-2 ${
                      needCarrier ? "sm:grid-cols-2" : ""
                    }`}
                  >
                    <div>
                      <div className="text-[10px] text-slate-500 mb-0.5">
                        Hình thức VT
                      </div>
                      <MasterPicker
                        type="HTVT"
                        value={b.transportTypeId}
                        displayName={b.transportTypeName}
                        disabled={!editable || lockedRecv}
                        onChange={(id, name, raw) => {
                          const can =
                            String(raw?.CanChonDVT || "")
                              .toLowerCase()
                              .match(/^(true|1|yes|có|co)$/) != null ||
                            String(id).toUpperCase().includes("THUE");
                          setBlocks((rows) =>
                            rows.map((x, i) =>
                              i === bi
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
                          Đơn vị VT
                        </div>
                        <MasterPicker
                          type="DVT"
                          value={b.carrierId}
                          displayName={b.carrierName}
                          disabled={!editable || lockedRecv}
                          onChange={(id, name) =>
                            setBlocks((rows) =>
                              rows.map((x, i) =>
                                i === bi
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
                      Biển số xe
                    </div>
                    <MasterPicker
                      type="XE"
                      value={b.vehicleId}
                      displayName={b.vehicleName}
                      disabled={!editable || lockedRecv || xeDisabled}
                      htvtId={b.transportTypeId || undefined}
                      htvtName={b.transportTypeName || undefined}
                      dvtId={
                        needCarrier ? b.carrierId || undefined : undefined
                      }
                      dvtName={
                        needCarrier ? b.carrierName || undefined : undefined
                      }
                      onChange={(id, name) =>
                        setBlocks((rows) =>
                          rows.map((x, i) =>
                            i === bi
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
                        Hàng hóa
                      </div>
                      <MasterPicker
                        type="HH"
                        value={b.productId}
                        displayName={b.productName}
                        supplierId={order?.supplierId}
                        disabled={!editable || lockedRecv}
                        onChange={(id, name, raw) => {
                          // KH mặc định theo PhanLoaiHH: Bao→acghangB, Rời→acghangR
                          const defKh = defaultPlanKhFromPhanLoai(
                            phanLoaiFromMasterRaw(raw)
                          );
                          setBlocks((rows) =>
                            rows.map((x, i) => {
                              if (i !== bi) return x;
                              return {
                                ...x,
                                productId: id,
                                productName: name,
                                tyleChiahet: parseTyleChiahet(raw),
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
                        Khu vực/Công trình
                      </div>
                      <MasterPicker
                        type="KV"
                        value={b.regionId}
                        displayName={b.regionName}
                        disabled={!editable || lockedRecv}
                        onChange={(id, name) =>
                          setBlocks((rows) =>
                            rows.map((x, i) =>
                              i === bi
                                ? { ...x, regionId: id, regionName: name }
                                : x
                            )
                          )
                        }
                      />
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-end gap-2">
                    <div className="flex-1">
                      <div className="text-[10px] text-slate-500 mb-0.5">
                        Ghi chú
                      </div>
                      <input
                        value={b.note}
                        disabled={!editable || lockedRecv}
                        onChange={(e) =>
                          setBlocks((rows) =>
                            rows.map((x, i) =>
                              i === bi ? { ...x, note: e.target.value } : x
                            )
                          )
                        }
                        className="w-full px-3 py-2 rounded-lg border text-sm disabled:bg-slate-100"
                      />
                    </div>
                    <div className="text-right text-[11px] text-slate-600 pb-1 shrink-0">
                      Tổng KH: <b>{khSum.toFixed(2)}</b>
                      <span className="mx-1">·</span>
                      {b.isNew ? "Mới tạo" : b.status}
                    </div>
                  </div>

                  {/* GH table — Chi tiết KH chỉ khi YeuCauChitiet=true */}
                  <div className="overflow-x-auto border rounded-lg">
                    <table className="w-full text-[12px]">
                      <thead className="bg-slate-200 text-slate-700">
                        <tr>
                          <th className="px-2 py-1.5 text-left">Khách hàng</th>
                          <th className="px-2 py-1.5 text-left">Chi tiết KH</th>
                          <th className="px-2 py-1.5 text-center w-24">Đặt hàng</th>
                          <th className="px-2 py-1.5 text-center w-20">Thực giao</th>
                          <th className="w-8" />
                        </tr>
                      </thead>
                      <tbody>
                        {b.deliveries.map((g, gi) => (
                          <tr key={g.key} className="border-t">
                            <td className="px-1 py-1 min-w-[140px]">
                              <MasterPicker
                                type="KH"
                                value={g.customerId}
                                displayName={g.customerName}
                                disabled={!editable || lockedRecv}
                                onChange={(id, name, raw) => {
                                  const needDetail = parseYeuCauChitiet(raw);
                                  setBlocks((rows) =>
                                    rows.map((x, i) =>
                                      i === bi
                                        ? {
                                            ...x,
                                            deliveries: x.deliveries.map(
                                              (dd, j) =>
                                                j === gi
                                                  ? {
                                                      ...dd,
                                                      customerId: id,
                                                      customerName: name,
                                                      requireCustomerDetail:
                                                        needDetail,
                                                      // Đổi KH → xóa chi tiết cũ nếu KH mới không yêu cầu
                                                      customerDetail: needDetail
                                                        ? dd.customerDetail
                                                        : "",
                                                    }
                                                  : dd
                                            ),
                                          }
                                        : x
                                    )
                                  );
                                }}
                              />
                            </td>
                            <td className="px-1 py-1">
                              {g.requireCustomerDetail ? (
                                <input
                                  value={g.customerDetail}
                                  disabled={!editable || lockedRecv}
                                  onChange={(e) =>
                                    setBlocks((rows) =>
                                      rows.map((x, i) =>
                                        i === bi
                                          ? {
                                              ...x,
                                              deliveries: x.deliveries.map(
                                                (dd, j) =>
                                                  j === gi
                                                    ? {
                                                        ...dd,
                                                        customerDetail:
                                                          e.target.value,
                                                      }
                                                    : dd
                                              ),
                                            }
                                          : x
                                      )
                                    )
                                  }
                                  className="w-full px-2 py-1.5 border rounded text-sm disabled:bg-slate-100"
                                  placeholder="Chi tiết khách *"
                                />
                              ) : (
                                <span
                                  className="block px-2 py-1.5 text-[11px] text-slate-400 bg-slate-100 rounded border border-slate-200"
                                  title="Khách không yêu cầu chi tiết (YeuCauChitiet=false)"
                                >
                                  Không áp dụng
                                </span>
                              )}
                            </td>
                            <td className="px-1 py-1">
                              {(() => {
                                const qty = parseDecimalVN(g.plannedQty);
                                const stepErr =
                                  qty > 0
                                    ? stepErrorMsg(
                                        b.productName || b.productId,
                                        qty,
                                        b.tyleChiahet
                                      )
                                    : null;
                                return (
                                  <>
                                    <DecimalInput
                                      value={g.plannedQty}
                                      disabled={!editable || lockedRecv}
                                      className={
                                        stepErr
                                          ? "border-red-400 bg-red-50 focus:ring-red-300"
                                          : undefined
                                      }
                                      onValueChange={(display) =>
                                        setBlocks((rows) =>
                                          rows.map((x, i) =>
                                            i === bi
                                              ? {
                                                  ...x,
                                                  deliveries: x.deliveries.map(
                                                    (dd, j) =>
                                                      j === gi
                                                        ? {
                                                            ...dd,
                                                            plannedQty: display,
                                                          }
                                                        : dd
                                                  ),
                                                }
                                              : x
                                          )
                                        )
                                      }
                                    />
                                    {stepErr && (
                                      <p className="text-[10px] text-red-600 font-medium mt-0.5 leading-snug">
                                        {stepErr}
                                      </p>
                                    )}
                                  </>
                                );
                              })()}
                            </td>
                            <td className="px-1 py-1 text-center text-slate-500">
                              {g.actualQty.toFixed(2)}
                            </td>
                            <td className="px-1 py-1">
                              {editable && !lockedRecv && (
                                <button
                                  type="button"
                                  disabled={b.deliveries.length <= 1}
                                  onClick={() =>
                                    setBlocks((rows) =>
                                      rows.map((x, i) =>
                                        i === bi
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
                                  className="w-7 h-7 rounded bg-red-500 text-white font-bold disabled:opacity-30"
                                >
                                  ×
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {editable && !lockedRecv && (
                    <button
                      type="button"
                      className="text-xs font-semibold text-sky-600"
                      onClick={() =>
                        setBlocks((rows) =>
                          rows.map((x, i) => {
                            if (i !== bi) return x;
                            const last = x.deliveries[x.deliveries.length - 1];
                            return {
                              ...x,
                              deliveries: [...x.deliveries, emptyGh(last)],
                            };
                          })
                        )
                      }
                    >
                      + Thêm khách
                    </button>
                  )}
                </div>
              );
            })}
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
          <div className="flex flex-wrap gap-2 justify-end">
            {editable && blocks.length < 6 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setBlocks((rows) => [...rows, emptyBlock()])}
                className="px-3 py-2 text-sm font-semibold rounded-xl border border-slate-300 bg-white hover:bg-slate-50"
              >
                + Thêm xe
              </button>
            )}
            {editable && (
              <button
                type="button"
                disabled={busy || loading}
                onClick={saveAll}
                title="Shift+S hoặc Ctrl+Enter — lưu · Ctrl+D — copy khối xe cuối"
                className="px-4 py-2 text-sm font-bold rounded-xl bg-sky-500 text-white hover:bg-sky-400 disabled:opacity-50"
              >
                {busy ? "Đang lưu…" : "💾 LƯU THAY ĐỔI"}
                {!busy && (
                  <span className="ml-2 text-[11px] font-semibold opacity-80">
                    ⇧S
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="px-3 py-2 text-sm font-semibold rounded-xl bg-slate-200 text-slate-700"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
