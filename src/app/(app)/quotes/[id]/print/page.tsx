import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { requireUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { canSeeSales } from "@/lib/perm";
import { getQuote } from "@/lib/services/quotes";
import { formatMoney, formatQty } from "@/lib/pricing";
import { company, conditions, docLabels } from "@/lib/quoteDoc";
import fs from "node:fs";
import path from "node:path";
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
  const domestic = q.customerType === "domestic";
  const hasLogo = brandingExists("logo.png");
  const showStamp = c.stamp && !draft && brandingExists("stamp.png");
  const date = (q.finalizedAt ?? q.createdAt).toISOString().slice(0, 10).split("-").reverse().join(".");
  const valid = q.validUntil.split("-").reverse().join(".");
  const cell = "border border-slate-500 px-1.5 py-1";
  const head = [L.item, L.description, L.spec, L.brand, L.unit, L.qty, `${L.price} (${cur})`, ...(domestic ? [L.vat] : []), `${L.amount} (${cur})`];
  return (
    <div className="relative mx-auto max-w-[210mm] bg-white p-6 text-[12.5px] leading-snug print:p-0">
      <style>{`@page { size: A4; margin: 10mm; } header.no-print{display:none}`}</style>
      {draft && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-6xl font-bold text-red-200 opacity-60 [transform:rotate(-20deg)]">
          {L.draft}
        </div>
      )}
      <div className="no-print mb-3 flex justify-end"><PrintButton /></div>
      {/* Company header, as on the existing Galaxy quotation template */}
      <div className="flex items-center gap-4 border-b-2 border-sky-800 pb-2">
        {hasLogo && <img src="/api/branding/logo" alt="logo" className="h-20 w-auto" />}
        <div>
          <div className="text-[15px] font-bold text-sky-900">{c.name}</div>
          {c.nameZh && <div className="text-[14px] font-semibold text-sky-900">{c.nameZh}</div>}
          {c.taxCode && <div>Mã số thuế (Tax code): {c.taxCode}</div>}
          <div>Địa chỉ: {c.address}</div>
          {(c.email || c.phone) && <div>{c.email && `Email: ${c.email}`}{c.email && c.phone ? "　" : ""}{c.phone && `Điện thoại: ${c.phone}`}</div>}
          {c.bank && <div>{c.bank}</div>}
        </div>
      </div>
      <div className="my-3 text-center text-xl font-bold tracking-wide">{L.title}</div>
      <div className="grid grid-cols-2 gap-4">
        <table className="w-full border-collapse">
          <tbody>
            <tr><td colSpan={2} className={`${cell} bg-slate-100 font-semibold`}>{L.customerInfo}</td></tr>
            <tr><td className={`${cell} w-36`}>{L.to}</td><td className={cell}>{v.customer.name}</td></tr>
            <tr><td className={cell}>{L.address}</td><td className={cell}>{v.customer.address}</td></tr>
            <tr><td className={cell}>{L.contact}</td><td className={cell}>{v.customer.contact}</td></tr>
            <tr><td className={cell}>MST / Tax code</td><td className={cell}>{v.customer.taxCode}</td></tr>
          </tbody>
        </table>
        <table className="w-full border-collapse">
          <tbody>
            <tr><td colSpan={2} className={`${cell} bg-slate-100 font-semibold`}>{L.quoteInfo}</td></tr>
            <tr><td className={`${cell} w-36`}>{L.date}</td><td className={cell}>{date}</td></tr>
            <tr><td className={cell}>{L.no}</td><td className={cell}>{q.quoteNo}{q.revision ? `-R${q.revision}` : ""}</td></tr>
            <tr><td className={cell}>{L.quoter}</td><td className={cell}>{v.salesName}</td></tr>
            <tr><td className={cell}>{L.validUntil}</td><td className={cell}>{valid}</td></tr>
          </tbody>
        </table>
      </div>
      <p className="my-2">{L.intro}</p>
      <table className="w-full border-collapse text-[12px]">
        <thead>
          <tr className="bg-slate-100">
            {head.map((h) => <th key={h} className={cell}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {v.lines.map((l) => (
            <tr key={l.id}>
              <td className={`${cell} text-center`}>{l.lineNo}</td>
              <td className={`${cell} min-w-[44mm] whitespace-pre-wrap`}>{l.description}</td>
              <td className={`${cell} whitespace-pre-wrap`}>{l.spec}</td>
              <td className={cell}>{l.brandName}</td>
              <td className={`${cell} text-center`}>{l.unit}</td>
              <td className={`${cell} text-right`}>{formatQty(l.qty)}</td>
              <td className={`${cell} text-right`}>{formatMoney(l.unitPrice, cur)}</td>
              {domestic && <td className={`${cell} text-center`}>{Number(l.vatRate)}%</td>}
              <td className={`${cell} text-right`}>{formatMoney(Number(l.qty) * Number(l.unitPrice ?? 0), cur)}</td>
            </tr>
          ))}
          <tr>
            <td colSpan={head.length - 1} className={`${cell} text-right font-semibold`}>{L.subtotalLong}</td>
            <td className={`${cell} text-right font-semibold`}>{formatMoney(v.totals.subtotal, cur)}</td>
          </tr>
          {v.totals.vatGroups.map((g) => (
            <tr key={g.rate}>
              <td colSpan={head.length - 1} className={`${cell} text-right`}>{L.vat} {g.rate}%</td>
              <td className={`${cell} text-right`}>{formatMoney(g.vat, cur)}</td>
            </tr>
          ))}
          <tr>
            <td colSpan={head.length - 1} className={`${cell} text-right font-bold`}>{L.totalLong}</td>
            <td className={`${cell} text-right font-bold`}>{formatMoney(v.totals.total, cur)} {cur}</td>
          </tr>
        </tbody>
      </table>
      <div className="mt-3">
        <div className="font-semibold">{L.conditions}</div>
        <ol className="list-decimal pl-5">
          {conditions(q, q.language).map((t) => <li key={t}>{t}</li>)}
        </ol>
      </div>
      <div className="mt-6 grid grid-cols-2 text-center font-semibold">
        <div>{L.signCustomer}</div>
        <div className="relative">
          {L.signSeller}
          {showStamp && (
            <div className="relative mx-auto mt-1 h-40 w-44">
              <img src="/api/branding/stamp" alt="" className="absolute inset-0 h-full w-full object-contain" />
            </div>
          )}
          {!showStamp && <div className="h-28" />}
        </div>
      </div>
    </div>
  );
}

function brandingExists(file: string) {
  return fs.existsSync(path.join(process.cwd(), "data", "branding", file));
}
