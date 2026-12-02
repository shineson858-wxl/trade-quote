"use client";
import { useEffect, useState, useTransition } from "react";
import { createFromDraftAction, draftFromInquiryAction } from "../actions";

type LookupResponse = { ok: true; data: { lines: [number, NonNullable<DraftLine["web"]>][]; error: string | null; searchedAt: string } } | { ok: false; error: string };
async function lookupPrices(items: unknown[], opts: { skipVipomall?: boolean; skipAi?: boolean }): Promise<LookupResponse> {
  try {
    const res = await fetch("/api/price-lookup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items, ...opts }) });
    return (await res.json()) as LookupResponse;
  } catch {
    return { ok: false, error: "查价请求失败，请检查网络 / Lỗi mạng" };
  }
}
import { CUSTOMER_TYPE_LABEL } from "@/lib/labels";
import type { Draft, DraftLine } from "@/lib/services/autofill";
import { formatMoney } from "@/lib/pricing";

type C = { id: number; code: string; name: string; type: string };
type P = { id: number; label: string };

/**
 * Two steps: (1) the salesperson presses a button to pre-fill a draft from the inquiry (AI when configured);
 * (2) they check customer, products and quantities, then confirm. Nothing is saved before step 2.
 */
export function NewQuoteForm({ customers, products, aiEnabled, accept }: { customers: C[]; products: P[]; aiEnabled: boolean; accept: string }) {
  const [customerId, setCustomerId] = useState<number | "">("");
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [requiredDate, setRequiredDate] = useState("");
  const [pending, start] = useTransition();
  // Price lookup runs after the draft is on screen; the quoter can review (and even confirm) meanwhile.
  const [lookup, setLookup] = useState<{ done: number; total: number; stage: string } | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupQueue, setLookupQueue] = useState<DraftLine[] | null>(null);
  useEffect(() => {
    if (!lookupQueue) return;
    setLookupQueue(null);
    void runLookup(lookupQueue);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookupQueue]);

  const applyWeb = (entries: [number, NonNullable<DraftLine["web"]>][]) =>
    setLines((ls) => ls.map((l, i) => {
      const hit = entries.find(([line]) => line === i + 1);
      return hit ? { ...l, web: hit[1] } : l;
    }));

  const runLookup = async (ls: DraftLine[]) => {
    setLookupError(null);
    const items = ls.map((l, i) => ({ line: i + 1, productId: l.productId, item: l.item, brand: l.brand, model: l.model, spec: l.spec, unit: l.unit }));
    const found = new Set<number>();
    const errors: string[] = [];
    // 1) VipoMall, one line at a time so prices appear as they are found.
    for (let k = 0; k < items.length; k++) {
      setLookup({ done: k, total: items.length, stage: "VipoMall" });
      const r = await lookupPrices([items[k]], { skipAi: true });
      if (!r.ok) { errors.push(r.error); continue; }
      if (r.data.error) errors.push(r.data.error);
      const ok = r.data.lines.filter(([, w]) => w.chosen != null);
      ok.forEach(([line]) => found.add(line));
      applyWeb(r.data.lines);
    }
    // 2) One AI web search for everything VipoMall did not price.
    const rest = items.filter((it) => !found.has(it.line));
    if (rest.length) {
      setLookup({ done: items.length - rest.length, total: items.length, stage: "AI 联网搜索" });
      const r = await lookupPrices(rest, { skipVipomall: true });
      if (!r.ok) errors.push(r.error);
      else {
        if (r.data.error) errors.push(r.data.error);
        // Keep the VipoMall reason when AI found nothing either.
        setLines((cur) => cur.map((l, i) => {
          const hit = r.data.lines.find(([line]) => line === i + 1);
          if (!hit) return l;
          const w = hit[1];
          return { ...l, web: w.chosen != null ? w : { ...w, reason: [l.web?.reason, w.reason].filter(Boolean).join("；") } };
        }));
      }
    }
    setLookup(null);
    if (errors.length) setLookupError([...new Set(errors)].join("；"));
  };

  const recognize = () =>
    start(async () => {
      setErr(null);
      const fd = new FormData();
      fd.set("inquiry", text);
      files.forEach((f) => fd.append("files", f));
      const r = await draftFromInquiryAction(fd);
      if (!r.ok) return setErr(r.error);
      setDraft(r.data);
      setLines(r.data.lines);
      // Started outside this transition (see effect below) so "confirm" stays usable while prices are looked up.
      if (aiEnabled && r.data.lines.length) setLookupQueue(r.data.lines);
      if (r.data.requiredDate) setRequiredDate(r.data.requiredDate);
      if (r.data.customerId && !customerId) setCustomerId(r.data.customerId);
    });

  const confirm = () =>
    start(async () => {
      setErr(null);
      if (!customerId) return setErr("请选择客户 / Chọn khách hàng");
      const r = await createFromDraftAction({
        customerId: Number(customerId),
        inquiryText: text,
        lines: lines.map((l) => {
          const offer = l.web && l.web.chosen != null ? l.web.offers[l.web.chosen] : null;
          return {
            productId: l.productId,
            item: l.productId ? [l.brand, l.item, l.model, l.spec].filter(Boolean).join(" ") : l.item,
            qty: l.qty,
            unit: l.unit,
            brand: l.brand,
            model: l.model,
            spec: l.spec,
            webOffer: offer,
            webSearchedAt: l.web?.searchedAt ?? null,
          };
        }),
        webSearchedAt: draft?.webSearchedAt,
        deliveryTime: draft?.deliveryTime,
        requiredDate: requiredDate || null,
        deliveryPlace: draft?.deliveryPlace,
        incoterm: draft?.incoterm,
        paymentTerms: draft?.paymentTerms,
        missing: draft?.missing,
      });
      if (r && !r.ok) setErr(r.error);
    });

  const upd = (i: number, patch: Partial<DraftLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const unmatched = lines.filter((l) => !l.productId).length;

  return (
    <div className="space-y-3">
      <div className="card space-y-3">
        <div>
          <label className="label" htmlFor="customerId">客户 / Khách hàng（决定币种、语言、贸易术语；AI 识别后可自动带出）</label>
          <select id="customerId" className="input" value={customerId} onChange={(e) => setCustomerId(e.target.value ? Number(e.target.value) : "")}>
            <option value="">请选择 / Chọn khách hàng</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>{c.code} · {c.name} · {CUSTOMER_TYPE_LABEL[c.type]}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="inquiry">粘贴客户询价 / Dán nội dung yêu cầu báo giá</label>
          <textarea id="inquiry" rows={7} className="input font-mono" value={text} onChange={(e) => setText(e.target.value)}
            placeholder={"铁40带丝弯头 200个\nMàn hình 24 inch SL: 5 cái\nPLC S7-1200 x 2"} />
        </div>
        <div>
          <label className="label" htmlFor="files">或上传询价文件 / Hoặc tải tệp（PDF、截图、Excel、邮件，最多 5 个）</label>
          <input id="files" type="file" multiple accept={accept} disabled={!aiEnabled}
            onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
          {!aiEnabled && <p className="mt-1 text-xs text-amber-700">未配置 AI 密钥：只能用文字，按本地规则拆行。/ Chưa cấu hình AI.</p>}
        </div>
        <p className="text-xs text-slate-500">
          AI 只读取你粘贴或上传的询价内容和商品名称，不会收到任何价格、成本或其他客户的信息。识别结果只是预填，需要你核对后确认才会生成报价单。
        </p>
        <button type="button" className="btn-primary" disabled={pending || (!text.trim() && !files.length)} onClick={recognize}>
          {pending && !draft ? (aiEnabled ? "AI 识别中，约 10–20 秒… Đang nhận diện…" : "识别中… Đang nhận diện…") : aiEnabled ? "AI 识别并查价预填 / AI điền trước" : "识别预填 / Nhận diện"}
        </button>
      </div>

      {err && <div className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-800">{err}</div>}

      {draft && (
        <div className="card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">核对预填结果 / Kiểm tra kết quả {draft.source === "ai" ? "（AI）" : "（本地规则）"}</h2>
            <span className="text-xs text-slate-500">{lines.length} 行，{unmatched} 行未匹配商品</span>
          </div>
          {draft.customerHint && (
            <p className="text-sm">
              询价中的客户：<b>{draft.customerHint}</b>
              {draft.customerCandidates.length === 0 && <span className="ml-2 text-amber-700">客户档案里没有找到，请在上方选择或先新增客户</span>}
              {draft.customerCandidates.length > 0 && !draft.customerId && (
                <span className="ml-2">可能是：{draft.customerCandidates.map((c) => (
                  <button key={c.id} type="button" className="mr-1 text-sky-700 underline" onClick={() => setCustomerId(c.id)}>{c.label}</button>
                ))}</span>
              )}
            </p>
          )}
          <div className="overflow-x-auto">
            <table className="tbl min-w-[1000px]">
              <thead><tr><th>#</th><th>询价内容</th><th className="min-w-[260px]">匹配商品（含品牌）</th><th className="min-w-[260px]">参考价（VipoMall / AI 网络；品牌 · 供应商 · 来源）</th><th>数量</th><th>单位</th><th></th></tr></thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} className={l.productId ? "" : "bg-amber-50"}>
                    <td>{i + 1}</td>
                    <td>
                      <input className="input" value={l.item} onChange={(e) => upd(i, { item: e.target.value })} />
                      <div className="mt-1 text-xs text-slate-500">{[l.brand && `品牌 ${l.brand}`, l.model && `型号 ${l.model}`, l.spec].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td>
                      <select className="input" value={l.productId ?? ""} onChange={(e) => upd(i, { productId: e.target.value ? Number(e.target.value) : null, matchedBy: null })}>
                        <option value="">— 未匹配（报价单里再选）—</option>
                        {l.candidates.length > 0 && (
                          <optgroup label="推荐 Gợi ý">
                            {l.candidates.map((c) => <option key={c.productId} value={c.productId}>{c.label}</option>)}
                          </optgroup>
                        )}
                        <optgroup label="全部商品 Tất cả">
                          {products.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                        </optgroup>
                      </select>
                      {l.matchedBy && <div className="mt-1 text-xs text-sky-700">{l.matchedBy === "ai" ? "AI 匹配，请核对" : "自动匹配"}</div>}
                    </td>
                    <td className="text-xs">
                      {!l.web ? (
                        <span className="text-slate-400">{lookup ? "查价中…" : "—"}</span>
                      ) : (
                        <>
                          {l.web.offers.some((o) => o.ok) && (
                            <select className="input text-xs" value={l.web.chosen ?? ""} onChange={(e) => upd(i, { web: { ...l.web!, chosen: e.target.value === "" ? null : Number(e.target.value) } })}>
                              <option value="">不采用网络价</option>
                              {l.web.offers.map((o, k) => o.ok && (
                                <option key={k} value={k}>{o.source === "vipomall" ? "[VipoMall] " : "[网络] "}{o.brand} · {o.supplier} · {formatMoney(o.price, o.currency === "VND" ? "VND" : "USD")} {o.currency}</option>
                              ))}
                            </select>
                          )}
                          {l.web.chosen != null && (() => {
                            const o = l.web.offers[l.web.chosen];
                            return (
                              <div className="mt-1">
                                <a className="break-all text-sky-700 underline" href={o.url!} target="_blank" rel="noreferrer noopener">{o.pageTitle || o.url}</a>
                                <div className="text-slate-500">{o.priceIncludesVat == null ? "含税未知" : o.priceIncludesVat ? "含税" : "不含税"}{o.terms ? ` · ${o.terms}` : ""} · 查询于 {l.web.searchedAt?.slice(0, 16).replace("T", " ")}</div>
                              </div>
                            );
                          })()}
                          {l.web.reason && <div className="text-amber-700">未填价格：{l.web.reason}</div>}
                        </>
                      )}
                    </td>
                    <td><input className="input w-24 text-right" inputMode="decimal" value={l.qty} onChange={(e) => upd(i, { qty: e.target.value })} /></td>
                    <td><input className="input w-20" value={l.unit} onChange={(e) => upd(i, { unit: e.target.value })} /></td>
                    <td><button type="button" className="btn !px-2 text-xs" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>删</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {draft.notices.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
              <b>AI 辅助未完全起作用 / AI chưa hoạt động đầy đủ：</b>
              <ul className="list-disc pl-5">{draft.notices.map((n) => <li key={n}>{n}</li>)}</ul>
            </div>
          )}
          {lookup && (
            <div className="rounded-md border border-sky-200 bg-sky-50 p-2 text-sm text-sky-900">
              正在查价（{lookup.stage}）：{lookup.done}/{lookup.total} 行… 可以先核对商品和数量 / Đang tra giá…
            </div>
          )}
          {lookupError && <div className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-800">{lookupError}</div>}
          {draft.webError && (
            <div className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-800">{draft.webError}</div>
          )}
          {lines.some((l) => l.web) && (
            <p className="text-xs text-slate-500">
              网络参考价来自 AI 联网搜索，每条都有品牌、供应商和来源链接。确认后会存为“AI 网络参考价”（有效 30 天），系统据此计算建议售价；没有可靠来源的行不填价格。
            </p>
          )}
          {(draft.deliveryTime || draft.deliveryPlace || draft.incoterm || draft.paymentTerms) && (
            <p className="text-sm text-slate-700">
              {draft.deliveryTime && <>交期：{draft.deliveryTime}　</>}
              {draft.deliveryPlace && <>交货地：{draft.deliveryPlace}　</>}
              {draft.incoterm && <>术语：{draft.incoterm}　</>}
              {draft.paymentTerms && <>付款：{draft.paymentTerms}</>}
            </p>
          )}
          {draft.missing.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900">
              还需要向客户确认：<ul className="list-disc pl-5">{draft.missing.map((m) => <li key={m}>{m}</li>)}</ul>
            </div>
          )}
          <label className="block max-w-xs">
            <span className="label">客户要求交期 / Ngày khách cần hàng（供货来不及的行会标红）</span>
            <input type="date" className="input" value={requiredDate} onChange={(e) => setRequiredDate(e.target.value)} />
          </label>
          <button type="button" className="btn-primary" disabled={pending || !customerId || lines.length === 0} onClick={confirm}>
            确认，生成报价单 / Xác nhận tạo báo giá
          </button>
          <p className="text-xs text-slate-500">生成后系统按价格库计算建议售价，你仍可在报价单里修改。</p>
        </div>
      )}
    </div>
  );
}
