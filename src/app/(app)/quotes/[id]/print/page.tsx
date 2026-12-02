import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { requireUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { canSeeSales } from "@/lib/perm";
import { getQuote } from "@/lib/services/quotes";
import { formatMoney, formatQty } from "@/lib/pricing";
import { company, docLabels } from "@/lib/quoteDoc";
import { EXPORTABLE } from "@/lib/labels";
import { PrintButton } from "./PrintButton";

export default async function PrintQuote({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser(canSeeSales);
  const { id } = await params;
  let v;
  try {
    v = await getQuote(await getDb(), user, Number(id));
  } catch (e) {
    if (e instanceof AppError) notFound();
    throw e;
  }
  const q = v.quote;
  const L = docLabels(q.language);
  const c = company();
  const cur = q.currency;
  const draft = !EXPORTABLE.includes(q.status);
  return (
    <div className="relative mx-auto max-w-[210mm] bg-white p-6 text-[13px] print:p-0">
      <style>{`@page { size: A4; margin: 12mm; } header.no-print{display:none}`}</style>
      {draft && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-6xl font-bold text-red-200 opacity-60 [transform:rotate(-20deg)]">
          {L.draft}
        </div>
      )}
      <div className="no-print mb-3 flex justify-end"><PrintButton /></div>
      <div className="flex justify-between border-b pb-2">
        <div>
          <div className="text-base font-semibold">{c.name}</div>
          <div>{c.address}</div>
          {c.taxCode && <div>MST / Tax code: {c.taxCode}</div>}
          {c.phone && <div>{c.phone}</div>}
        </div>
        <div className="text-right">
          <div className="text-xl font-bold">{L.title}</div>
          <div>{L.no}: {q.quoteNo}{q.revision ? `-R${q.revision}` : ""}</div>
          <div>{L.date}: {(q.finalizedAt ?? q.createdAt).toISOString().slice(0, 10)}</div>
          <div>{L.validUntil}: {q.validUntil}</div>
        </div>
      </div>
      <div className="my-2">
        <div>{L.to}: <b>{v.customer.name}</b></div>
        {v.customer.address && <div>{v.customer.address}</div>}
        {v.customer.taxCode && <div>MST / Tax code: {v.customer.taxCode}</div>}
        <div>{L.sales}: {v.salesName}</div>
      </div>
      <table className="w-full border-collapse text-[12px]">
        <thead>
          <tr className="bg-slate-100">
            {[L.item, L.description, L.brand, L.spec, L.unit, L.qty, `${L.price} (${cur})`, ...(q.customerType === "domestic" ? [L.vat] : []), `${L.amount} (${cur})`].map((h) => (
              <th key={h} className="border border-slate-400 px-1 py-1">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {v.lines.map((l) => (
            <tr key={l.id}>
              <td className="border border-slate-400 px-1 text-center">{l.lineNo}</td>
              <td className="border border-slate-400 px-1 whitespace-pre-wrap">{l.description}</td>
              <td className="border border-slate-400 px-1">{l.brandName}</td>
              <td className="border border-slate-400 px-1 whitespace-pre-wrap">{l.spec}</td>
              <td className="border border-slate-400 px-1 text-center">{l.unit}</td>
              <td className="border border-slate-400 px-1 text-right">{formatQty(l.qty)}</td>
              <td className="border border-slate-400 px-1 text-right">{formatMoney(l.unitPrice, cur)}</td>
              {q.customerType === "domestic" && <td className="border border-slate-400 px-1 text-center">{Number(l.vatRate)}%</td>}
              <td className="border border-slate-400 px-1 text-right">{formatMoney(Number(l.qty) * Number(l.unitPrice ?? 0), cur)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 ml-auto w-80">
        <div className="flex justify-between"><span>{L.subtotal}</span><span>{formatMoney(v.totals.subtotal, cur)}</span></div>
        {v.totals.vatGroups.map((g) => (
          <div key={g.rate} className="flex justify-between"><span>{L.vat} {g.rate}%</span><span>{formatMoney(g.vat, cur)}</span></div>
        ))}
        <div className="flex justify-between border-t font-semibold"><span>{L.total}</span><span>{formatMoney(v.totals.total, cur)} {cur}</span></div>
      </div>
      <div className="mt-4 space-y-0.5">
        {q.incoterm && <div>{L.incoterm}: {q.incoterm} {q.incotermPlace} (Incoterms 2020)</div>}
        {q.paymentTerms && <div>{L.payment}: {q.paymentTerms}</div>}
        {q.deliveryTime && <div>{L.delivery}: {q.deliveryTime}</div>}
        {q.notes && <div>{L.notes}: {q.notes}</div>}
      </div>
    </div>
  );
}
