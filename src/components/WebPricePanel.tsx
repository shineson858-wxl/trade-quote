"use client";
import { useState, useTransition } from "react";
import { webConfirmAction, webSearchAction } from "@/app/(app)/web-price-actions";
import type { WebPriceResult } from "@/lib/services/webPrice";
import { formatMoney } from "@/lib/pricing";

/**
 * "AI 网络查价": press the button → AI searches the web → offers with brand, supplier and source link →
 * the user picks one and confirms. Only then is it saved, marked as a web reference price.
 */
export function WebPricePanel({ productId, onConfirmed, compact }: { productId: number; onConfirmed?: () => void; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [res, setRes] = useState<WebPriceResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const search = () =>
    start(async () => {
      setErr(null);
      setDone(null);
      setOpen(true);
      const r = await webSearchAction(productId);
      if (!r.ok) return setErr(r.error);
      setRes(r.data);
    });

  const confirm = (i: number) =>
    start(async () => {
      if (!res) return;
      const o = res.offers[i];
      const r = await webConfirmAction(productId, o, res.searchedAt);
      if (!r.ok) return setErr(r.error);
      setDone(`已采用 ${o.supplier} 的网络参考价，有效 30 天`);
      setRes(null);
      onConfirmed?.();
    });

  return (
    <div className={compact ? "" : "space-y-2"}>
      <button type="button" className="btn !px-2 !py-0.5 text-xs" disabled={pending} onClick={search}>
        {pending && !res ? "查价中…（约 1 分钟）" : "AI 网络查价 Tra giá web"}
      </button>
      {done && <div className="mt-1 text-xs text-emerald-700">{done}</div>}
      {open && (err || res) && (
        <div className="mt-2 w-full min-w-[520px] rounded-md border border-orange-200 bg-orange-50 p-2 text-xs">
          {err && <div className="text-red-700">{err}</div>}
          {res && (
            <>
              <div className="mb-1 font-medium">网络查价结果（{res.productLabel}，{res.searchedAt.slice(0, 16).replace("T", " ")}）</div>
              {res.offers.length === 0 && <div>没有找到带品牌和供应商的可靠报价。</div>}
              <table className="w-full">
                <tbody>
                  {res.offers.map((o, i) => (
                    <tr key={i} className={o.ok ? "" : "text-slate-400"}>
                      <td className="pr-2 align-top">
                        <div className="font-medium">{o.supplier ?? "?"} <span className="text-slate-500">{o.supplierCountry}</span></div>
                        <div>{o.brand} {o.model} {o.productTitle}</div>
                        {o.url && <a className="break-all text-sky-700 underline" href={o.url} target="_blank" rel="noreferrer noopener">{o.pageTitle || o.url}</a>}
                        {o.terms && <div className="text-slate-500">{o.terms}</div>}
                        {!o.ok && <div className="text-red-600">不可采用：{o.problems.join("；")}</div>}
                      </td>
                      <td className="pr-2 text-right align-top whitespace-nowrap">
                        {o.price ? `${formatMoney(o.price, o.currency === "VND" ? "VND" : "USD")} ${o.currency ?? ""}` : "—"}
                        <div className="text-slate-500">{o.priceIncludesVat == null ? "含税未知" : o.priceIncludesVat ? "含税" : "不含税"}</div>
                      </td>
                      <td className="align-top">
                        {o.ok && <button type="button" className="btn-primary !px-2 !py-0.5 text-xs" disabled={pending} onClick={() => confirm(i)}>采用</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {res.notes.length > 0 && <div className="mt-1 text-slate-600">{res.notes.join("；")}</div>}
              <div className="mt-1 text-slate-500">网络价格仅供参考，采用后标记为“AI 网络参考价”，有供应商正式报价时以正式报价为准。</div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
