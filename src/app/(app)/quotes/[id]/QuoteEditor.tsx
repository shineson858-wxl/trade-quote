"use client";
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  decideAction,
  outcomeAction,
  productDefaultsAction,
  repriceAction,
  reviseAction,
  saveQuoteAction,
  submitAction,
} from "../actions";
import { formatMoney, quoteTotals, type Currency } from "@/lib/pricing";
import { WebPricePanel } from "@/components/WebPricePanel";
import { CUSTOMER_TYPE_LABEL, EXPORTABLE, STATUS_COLOR, STATUS_LABEL } from "@/lib/labels";

type Line = {
  id?: number;
  productId: number | null;
  brandName: string;
  description: string;
  spec: string;
  unit: string;
  qty: string;
  unitPrice: string | null;
  vatRate: string;
  suggestedPrice?: string | null;
  costExpired?: boolean;
  costFromWeb?: boolean;
  costSourceType?: string | null;
  costTaxKnown?: boolean;
  costTaxIncluded?: boolean | null;
  leadTimeDays?: number | null;
  lateRisk?: boolean;
  noCost?: boolean;
  marginOk?: boolean | null;
  unitCost?: string | null;
  marginPct?: string | null;
  minMarginPct?: string | null;
  costBreakdown?: Record<string, string> | null;
  lastDeal?: { unitPrice: string; status: string; date: string } | null;
  dirty?: boolean;
};

type View = {
  quote: {
    id: number;
    quoteNo: string;
    revision: number;
    status: string;
    currency: Currency;
    customerType: "domestic" | "export" | "epe" | "export_cn";
    language: string;
    incoterm: string;
    incotermPlace: string;
    paymentTerms: string;
    deliveryTime: string;
    notes: string;
    validUntil: string;
    requiredDate: string | null;
    internalNotes: string;
    submitReason: string;
    approvalNote: string;
    fxSnapshot: { date: string; source: string; rates: Record<string, string> };
  };
  customer: { name: string; code: string };
  salesName: string;
  canSeeCost: boolean;
  lines: Line[];
};
type Product = { id: number; sku: string; label: string; unit: string };

const BREAKDOWN_LABEL: Record<string, string> = {
  goods: "货值 Giá hàng",
  freight: "运费 Cước",
  insurance: "保险 Bảo hiểm",
  cif: "CIF",
  duty: "关税 Thuế NK",
  dutyPct: "关税率 % Thuế suất",
  importVat: "进口增值税 VAT NK",
  clearance: "清关报关 Thông quan",
  delivery: "送货 Vận chuyển nội địa",
  other: "其他 Khác",
  landed: "到岸成本 Giá vốn",
};

export function QuoteEditor({ view, products, canEdit, canApprove, aiEnabled }: { view: View; products: Product[]; canEdit: boolean; canApprove: boolean; aiEnabled: boolean }) {
  const router = useRouter();
  const q = view.quote;
  const editable = canEdit && (q.status === "draft" || q.status === "rejected");
  const [lines, setLines] = useState<Line[]>(view.lines);
  const [header, setHeader] = useState({
    incoterm: q.incoterm,
    incotermPlace: q.incotermPlace,
    paymentTerms: q.paymentTerms,
    deliveryTime: q.deliveryTime,
    notes: q.notes,
    validUntil: q.validUntil,
    requiredDate: q.requiredDate ?? "",
  });
  const [reason, setReason] = useState(q.submitReason);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string; details?: string[] } | null>(null);
  const [pending, start] = useTransition();
  const dirty = lines.some((l) => l.dirty) || JSON.stringify(header) !== JSON.stringify({ incoterm: q.incoterm, incotermPlace: q.incotermPlace, paymentTerms: q.paymentTerms, deliveryTime: q.deliveryTime, notes: q.notes, validUntil: q.validUntil, requiredDate: q.requiredDate ?? "" });
  const cur = q.currency;
  const domestic = q.customerType === "domestic";
  const totals = useMemo(
    () => quoteTotals(lines.map((l) => ({ qty: num(l.qty, "USD"), unitPrice: num(l.unitPrice, cur), vatRate: num(l.vatRate, "USD") })), cur, domestic),
    [lines, cur, domestic],
  );
  const productByKey = useMemo(() => new Map(products.map((p) => [`${p.sku} · ${p.label}`, p])), [products]);
  const anyBelow = view.lines.some((l) => l.marginOk === false);

  const update = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch, dirty: true } : l)));

  /** After a web price is adopted: re-read the product's suggested price (cost stays on the server). */
  const refreshLine = (i: number, productId: number) =>
    start(async () => {
      const r = await productDefaultsAction(q.id, productId);
      if (!r.ok) return setMsg({ kind: "err", text: r.error });
      update(i, { unitPrice: r.data.suggestedPrice, suggestedPrice: r.data.suggestedPrice, noCost: r.data.noCost, costExpired: r.data.costExpired, costFromWeb: r.data.costFromWeb, marginOk: null });
      setMsg({ kind: "ok", text: "已按 AI 网络参考价预填建议售价，请核对后保存 / Đã điền giá đề xuất, vui lòng kiểm tra" });
    });

  const pickProduct = (i: number, key: string) => {
    const p = productByKey.get(key);
    if (!p) return;
    start(async () => {
      const r = await productDefaultsAction(q.id, p.id);
      if (!r.ok) return setMsg({ kind: "err", text: r.error });
      update(i, {
        productId: p.id,
        brandName: r.data.brandName,
        description: r.data.description,
        spec: r.data.spec,
        unit: r.data.unit,
        vatRate: r.data.vatRate,
        unitPrice: r.data.suggestedPrice,
        suggestedPrice: r.data.suggestedPrice,
        lastDeal: r.data.lastDeal,
        noCost: r.data.noCost,
        costExpired: r.data.costExpired,
        costFromWeb: r.data.costFromWeb,
        marginOk: null,
      });
    });
  };

  const save = (then?: () => Promise<void>) =>
    start(async () => {
      const r = await saveQuoteAction(
        q.id,
        lines.map((l) => ({ productId: l.productId, description: l.description, spec: l.spec, unit: l.unit, qty: l.qty, unitPrice: l.unitPrice, vatRate: l.vatRate })),
        header,
      );
      if (!r.ok) return setMsg({ kind: "err", text: r.error, details: r.details });
      setLines(r.data.lines as Line[]);
      setMsg({ kind: "ok", text: "已保存，毛利已按价格库重新核算 / Đã lưu" });
      if (then) await then();
      router.refresh();
    });

  const reprice = (reset: boolean) =>
    start(async () => {
      const r = await repriceAction(q.id, reset);
      if (!r.ok) return setMsg({ kind: "err", text: r.error, details: r.details });
      setLines(r.data.lines as Line[]);
      setMsg({ kind: "ok", text: reset ? "已重新报价：按最新价格库、品牌和汇率回到建议价 / Đã báo giá lại" : "已按今日汇率和最新采购价重算成本 / Đã tính lại giá vốn" });
      router.refresh();
    });

  const run = (fn: () => Promise<{ ok: boolean; error?: string; details?: string[] }>, okText: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return setMsg({ kind: "err", text: r.error ?? "", details: r.details });
      setMsg({ kind: "ok", text: okText });
      router.refresh();
    });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold">
            {q.quoteNo}
            {q.revision ? ` R${q.revision}` : ""}{" "}
            <span className={`rounded px-1.5 py-0.5 align-middle text-xs ${STATUS_COLOR[q.status]}`}>{STATUS_LABEL[q.status]}</span>
          </h1>
          <p className="text-sm text-slate-600">
            {view.customer.name} · {CUSTOMER_TYPE_LABEL[q.customerType]} · {cur} · {q.language === "en" ? "English" : q.language === "zh-en" ? "中文 + English" : "Tiếng Việt + 中文"} · {view.salesName}
          </p>
          <p className="text-xs text-slate-500">
            锁定汇率 Tỷ giá khóa {q.fxSnapshot.date}：
            {Object.entries(q.fxSnapshot.rates).filter(([c]) => c !== "VND").map(([c, r]) => `1 ${c} = ${formatMoney(r, "VND")} VND`).join("；")}
            {q.fxSnapshot.source ? `（${q.fxSnapshot.source}）` : ""}
          </p>
        </div>
        <div className="no-print flex flex-wrap gap-2">
          <Link href="/quotes" className="btn">← 列表</Link>
          <a href={`/quotes/${q.id}/print`} target="_blank" className="btn">打印 / PDF</a>
          {EXPORTABLE.includes(q.status) && <a href={`/api/quotes/${q.id}/excel`} className="btn">导出 Excel</a>}
        </div>
      </div>

      {q.internalNotes && (
        <div className="no-print whitespace-pre-wrap rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900">
          <b>内部提示（不会印在报价单上）/ Ghi chú nội bộ：</b>
          {"\n"}
          {q.internalNotes}
        </div>
      )}
      {q.status === "rejected" && q.approvalNote && (
        <div className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-800">负责人退回意见 / Lý do trả lại：{q.approvalNote}</div>
      )}
      {msg && (
        <div className={`rounded-md border p-2 text-sm ${msg.kind === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`}>
          {msg.text}
          {msg.details && <ul className="mt-1 list-disc pl-5">{msg.details.map((d) => <li key={d}>{d}</li>)}</ul>}
        </div>
      )}

      <div className="card !p-0">
        <div className="overflow-x-auto">
          <table className="tbl min-w-[1060px]">
            <thead>
              <tr>
                <th>#</th>
                <th className="min-w-[240px]">品名 / Tên hàng（品牌必填 Thương hiệu）</th>
                <th className="min-w-[160px]">规格型号 / Quy cách, model</th>
                <th>单位 ĐVT</th>
                <th className="text-right">数量 SL</th>
                <th className="text-right">单价 Đơn giá ({cur})</th>
                {domestic && <th className="text-right">VAT %</th>}
                <th className="text-right">金额 Thành tiền</th>
                <th>毛利 Lãi</th>
                {view.canSeeCost && <th className="text-right">到岸成本 Giá vốn</th>}
                {view.canSeeCost && <th className="text-right">毛利率 / 底线</th>}
                {editable && <th></th>}
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td className="text-slate-500">{i + 1}</td>
                  <td>
                    {editable ? (
                      <div className="space-y-1">
                        <input
                          className="input"
                          list="product-list"
                          placeholder={l.productId ? "更换商品 / Đổi hàng" : "搜索商品 / Tìm hàng: SKU, 品名, model"}
                          onChange={(e) => pickProduct(i, e.target.value)}
                        />
                        <textarea className="input" rows={2} value={l.description} onChange={(e) => update(i, { description: e.target.value })} />
                      </div>
                    ) : (
                      <div className="whitespace-pre-wrap">{l.description}</div>
                    )}
                    {!editable && (
                      <div className="mt-1 text-xs text-slate-600 sm:hidden">
                        {Number(l.qty)} {l.unit} × {formatMoney(l.unitPrice, cur)} = {formatMoney(String(Number(num(l.qty, "USD")) * Number(num(l.unitPrice, cur))), cur)} {cur}
                      </div>
                    )}
                    <div className="mt-1 flex flex-wrap gap-1 text-xs">
                      {l.brandName ? <span className="rounded bg-slate-100 px-1">品牌 {l.brandName}</span> : <span className="rounded bg-amber-100 px-1 text-amber-800">未匹配商品 / Chưa chọn hàng</span>}
                      {l.productId && l.noCost && <span className="rounded bg-amber-100 px-1 text-amber-800">无成本参考 / Chưa có giá vốn</span>}
                      {l.costExpired && <span className="rounded bg-amber-100 px-1 text-amber-800">成本已过期 / Giá vốn hết hạn</span>}
                      {l.costFromWeb && <span className="rounded bg-orange-100 px-1 text-orange-800">成本为参考价（{l.costSourceType === "vipomall" ? "VipoMall" : "AI 网络"}），未经供应商正式报价 / Giá tham khảo</span>}
                      {l.lateRisk && <span className="rounded bg-red-100 px-1 text-red-700">交期来不及：供货需 {l.leadTimeDays} 天 / Không kịp giao</span>}
                      {l.suggestedPrice && <span className="rounded bg-sky-50 px-1 text-sky-800">建议价 Giá đề xuất {formatMoney(l.suggestedPrice, cur)}</span>}
                      {editable && aiEnabled && l.productId && (
                        <WebPricePanel productId={l.productId} onConfirmed={() => refreshLine(i, l.productId!)} compact />
                      )}
                      {l.lastDeal && (
                        <span className="rounded bg-violet-50 px-1 text-violet-800">
                          上次{l.lastDeal.status === "won" ? "成交" : "报价"} {formatMoney(l.lastDeal.unitPrice, cur)}（{l.lastDeal.date}）
                        </span>
                      )}
                    </div>
                  </td>
                  <td>
                    {editable ? (
                      <textarea className="input" rows={2} value={l.spec ?? ""} onChange={(e) => update(i, { spec: e.target.value })} />
                    ) : (
                      <div className="whitespace-pre-wrap">{l.spec}</div>
                    )}
                  </td>
                  <td>{editable ? <input className="input w-20" value={l.unit} onChange={(e) => update(i, { unit: e.target.value })} /> : l.unit}</td>
                  <td className="text-right">{editable ? <input className="input w-24 text-right" inputMode="decimal" value={l.qty} onChange={(e) => update(i, { qty: e.target.value })} /> : Number(l.qty)}</td>
                  <td className="text-right">
                    {editable ? (
                      <input className="input w-32 text-right" inputMode="decimal" value={l.unitPrice ?? ""} onChange={(e) => update(i, { unitPrice: e.target.value })} />
                    ) : (
                      formatMoney(l.unitPrice, cur)
                    )}
                  </td>
                  {domestic && (
                    <td className="text-right">
                      {editable ? (
                        <select className="input w-20" value={String(Number(l.vatRate))} onChange={(e) => update(i, { vatRate: e.target.value })}>
                          <option value="0">0</option>
                          <option value="5">5</option>
                          <option value="8">8</option>
                          <option value="10">10</option>
                        </select>
                      ) : (
                        `${Number(l.vatRate)}%`
                      )}
                    </td>
                  )}
                  <td className="text-right whitespace-nowrap">{formatMoney(String(Number(num(l.qty, "USD")) * Number(num(l.unitPrice, cur))), cur)}</td>
                  <td>
                    {l.dirty ? (
                      <span className="text-xs text-slate-400">保存后核算</span>
                    ) : l.marginOk == null ? (
                      <span className="text-xs text-slate-400">—</span>
                    ) : l.marginOk ? (
                      <span className="inline-block h-3 w-3 rounded-full bg-emerald-500" title="达标 Đạt" />
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs text-red-700"><span className="inline-block h-3 w-3 rounded-full bg-red-500" />低于底线</span>
                    )}
                  </td>
                  {view.canSeeCost && (
                    <td className="text-right whitespace-nowrap">
                      {l.unitCost ? (
                        <details>
                          <summary className="cursor-pointer">{formatMoney(l.unitCost, cur)}</summary>
                          <div className="text-xs text-slate-500">
                            {l.costSourceType === "vipomall" ? "VipoMall 参考价" : l.costSourceType === "web" ? "AI 网络参考价" : "供应商报价"} ·{" "}
                            {l.costTaxKnown === false ? <span className="text-amber-700">含税未知</span> : l.costTaxIncluded ? "含税" : "不含税"}
                          </div>
                          <table className="mt-1 text-xs">
                            <tbody>
                              {Object.entries(l.costBreakdown ?? {}).map(([k, v]) => (
                                <tr key={k}><td className="pr-2 text-left text-slate-500">{BREAKDOWN_LABEL[k] ?? k}</td><td className="text-right">{k === "dutyPct" ? `${v}%` : formatMoney(v, cur)}</td></tr>
                              ))}
                            </tbody>
                          </table>
                        </details>
                      ) : "—"}
                    </td>
                  )}
                  {view.canSeeCost && (
                    <td className={`text-right whitespace-nowrap ${l.marginOk === false ? "text-red-700" : ""}`}>
                      {l.marginPct ? `${l.marginPct}%` : "—"} / {l.minMarginPct ? `${Number(l.minMarginPct)}%` : "—"}
                    </td>
                  )}
                  {editable && (
                    <td>
                      <button className="btn !px-2 text-xs" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>删 Xóa</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <datalist id="product-list">
          {products.map((p) => <option key={p.id} value={`${p.sku} · ${p.label}`} />)}
        </datalist>
        <div className="flex flex-wrap items-start justify-between gap-3 p-3">
          {editable ? (
            <button className="btn" onClick={() => setLines((ls) => [...ls, { productId: null, brandName: "", description: "", spec: "", unit: "", qty: "1", unitPrice: null, vatRate: domestic ? "10" : "0", dirty: true }])}>
              + 添加行 Thêm dòng
            </button>
          ) : <span />}
          <table className="text-sm">
            <tbody>
              <tr><td className="pr-4 text-slate-600">合计 Cộng tiền hàng</td><td className="text-right font-medium">{formatMoney(totals.subtotal, cur)} {cur}</td></tr>
              {totals.vatGroups.map((g) => (
                <tr key={g.rate}><td className="pr-4 text-slate-600">VAT {g.rate}%（{formatMoney(g.base, cur)}）</td><td className="text-right">{formatMoney(g.vat, cur)}</td></tr>
              ))}
              <tr><td className="pr-4 font-medium">总计 Tổng cộng</td><td className="text-right text-base font-semibold">{formatMoney(totals.total, cur)} {cur}</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="card grid gap-3 sm:grid-cols-2">
        {!domestic && (
          <>
            <Field label="贸易术语 Incoterm">
              <select className="input" disabled={!editable} value={header.incoterm} onChange={(e) => setHeader({ ...header, incoterm: e.target.value })}>
                {["EXW", "FCA", "FOB", "CFR", "CIF", "CPT", "CIP", "DAP", "DDP"].map((t) => <option key={t}>{t}</option>)}
              </select>
            </Field>
            <Field label="术语地点 Named place">
              <input className="input" disabled={!editable} value={header.incotermPlace} onChange={(e) => setHeader({ ...header, incotermPlace: e.target.value })} />
            </Field>
          </>
        )}
        <Field label="付款条件 Điều kiện thanh toán（只写一个）">
          <input className="input" disabled={!editable} value={header.paymentTerms} onChange={(e) => setHeader({ ...header, paymentTerms: e.target.value })} />
        </Field>
        <Field label="交期 Thời gian giao hàng">
          <input className="input" disabled={!editable} value={header.deliveryTime} onChange={(e) => setHeader({ ...header, deliveryTime: e.target.value })} />
        </Field>
        <Field label="客户要求交期 Ngày khách cần hàng">
          <input type="date" className="input" disabled={!editable} value={header.requiredDate} onChange={(e) => setHeader({ ...header, requiredDate: e.target.value })} />
        </Field>
        <Field label="有效期至 Hiệu lực đến">
          <input type="date" className="input" disabled={!editable} value={header.validUntil} onChange={(e) => setHeader({ ...header, validUntil: e.target.value })} />
        </Field>
        <Field label="备注 Ghi chú">
          <input className="input" disabled={!editable} value={header.notes} onChange={(e) => setHeader({ ...header, notes: e.target.value })} />
        </Field>
      </div>

      <div className="no-print card space-y-2">
        {editable && (
          <>
            <div className="flex flex-wrap gap-2">
              <button className="btn-primary" disabled={pending} onClick={() => save()}>保存 Lưu</button>
              <button className="btn" disabled={pending || dirty} title={dirty ? "请先保存" : ""} onClick={() => reprice(false)}>
                重算成本 Tính lại giá vốn
              </button>
              <button className="btn" disabled={pending || dirty} onClick={() => confirm("所有商品行改回建议售价？/ Đặt lại giá đề xuất?") && reprice(true)}>
                重新报价（回到建议价）
              </button>
            </div>
            {anyBelow && !dirty && (
              <div>
                <label className="label">低于最低毛利，需填写原因提交负责人审批 / Lý do gửi duyệt</label>
                <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
              </div>
            )}
            <button className="btn-primary" disabled={pending || dirty} title={dirty ? "请先保存" : ""} onClick={() => run(async () => {
              const r = await submitAction(q.id, reason);
              return r.ok ? { ok: true } : r;
            }, anyBelow ? "已提交负责人审批 / Đã gửi duyệt" : "已定稿，可导出 / Đã chốt")}>
              {anyBelow ? "提交审批 Gửi duyệt" : "定稿 Chốt báo giá"}
            </button>
            {dirty && <span className="ml-2 text-xs text-amber-700">有未保存修改 / Có thay đổi chưa lưu</span>}
          </>
        )}
        {q.status === "pending_approval" && (
          <div className="space-y-2">
            <p className="text-sm">业务员原因 / Lý do：{q.submitReason || "—"}</p>
            {canApprove && (
              <>
                <input className="input" placeholder="审批意见 / Ý kiến" value={note} onChange={(e) => setNote(e.target.value)} />
                <div className="flex gap-2">
                  <button className="btn-primary" disabled={pending} onClick={() => run(() => decideAction(q.id, true, note), "已批准并定稿 / Đã duyệt")}>批准 Duyệt</button>
                  <button className="btn-danger" disabled={pending} onClick={() => run(() => decideAction(q.id, false, note), "已退回 / Đã trả lại")}>退回 Trả lại</button>
                </div>
              </>
            )}
          </div>
        )}
        {q.status === "finalized" && canEdit && (
          <div className="flex flex-wrap gap-2">
            <button className="btn" disabled={pending} onClick={() => run(() => outcomeAction(q.id, true), "已标记成交 / Đã thành công")}>客户确认成交 Thành công</button>
            <button className="btn" disabled={pending} onClick={() => run(() => outcomeAction(q.id, false), "已标记未成交")}>未成交 Thất bại</button>
          </div>
        )}
        {canEdit && !["draft", "pending_approval"].includes(q.status) && (
          <button className="btn" disabled={pending} onClick={() => start(async () => { const r = await reviseAction(q.id); if (r && !r.ok) setMsg({ kind: "err", text: r.error }); })}>
            修订（新版本）Tạo phiên bản mới
          </button>
        )}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <span className="label">{label}</span>
      {children}
    </div>
  );
}

/** Lenient number for live totals: accepts 1.234.567 (VND) and 1,234.50; anything else counts as 0. */
function num(v: string | null | undefined, cur: Currency): string {
  let t = String(v ?? "").trim().replace(/\s/g, "");
  if (cur === "VND" && /^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  else t = t.replace(/,/g, "");
  return /^-?\d+(\.\d+)?$/.test(t) ? t : "0";
}
