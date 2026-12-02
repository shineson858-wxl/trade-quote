import ExcelJS from "exceljs";
import Decimal from "decimal.js";
import { getDb } from "@/db";
import { currentUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { getQuote } from "@/lib/services/quotes";
import { company, docLabels } from "@/lib/quoteDoc";
import { EXPORTABLE } from "@/lib/labels";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { id } = await params;
  let v;
  try {
    v = await getQuote(await getDb(), user, Number(id));
  } catch (e) {
    if (e instanceof AppError) return new Response(e.message, { status: e.code === "forbidden" ? 403 : 404 });
    throw e;
  }
  const q = v.quote;
  if (!EXPORTABLE.includes(q.status)) {
    return new Response("只有已定稿的报价可以导出 / Chỉ xuất báo giá đã chốt", { status: 409 });
  }
  const L = docLabels(q.language);
  const c = company();
  const cur = q.currency;
  const numFmt = cur === "VND" ? "#,##0" : "#,##0.00";
  const domestic = q.customerType === "domestic";

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Quotation", { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.addRow([c.name]).font = { bold: true, size: 13 };
  ws.addRow([c.address]);
  ws.addRow([]);
  ws.addRow([L.title]).font = { bold: true, size: 16 };
  ws.addRow([`${L.no}: ${q.quoteNo}${q.revision ? `-R${q.revision}` : ""}`, "", "", "", `${L.date}: ${(q.finalizedAt ?? q.createdAt).toISOString().slice(0, 10)}`]);
  ws.addRow([`${L.to}: ${v.customer.name}`, "", "", "", `${L.validUntil}: ${q.validUntil}`]);
  ws.addRow([]);
  const headers = [L.item, L.description, L.brand, L.spec, L.unit, L.qty, `${L.price} (${cur})`, ...(domestic ? [`${L.vat} %`] : []), `${L.amount} (${cur})`];
  const hr = ws.addRow(headers);
  hr.font = { bold: true };
  hr.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
    cell.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
    cell.alignment = { wrapText: true, vertical: "middle", horizontal: "center" };
  });
  for (const l of v.lines) {
    const amount = new Decimal(l.qty).mul(l.unitPrice ?? 0).toDecimalPlaces(cur === "VND" ? 0 : 2).toNumber();
    const row = ws.addRow([
      l.lineNo,
      l.description,
      l.brandName,
      l.spec,
      l.unit,
      Number(l.qty),
      Number(l.unitPrice ?? 0),
      ...(domestic ? [Number(l.vatRate)] : []),
      amount,
    ]);
    row.getCell(7).numFmt = numFmt;
    row.getCell(domestic ? 9 : 8).numFmt = numFmt;
    row.eachCell((cell) => {
      cell.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
      cell.alignment = { wrapText: true, vertical: "top" };
    });
  }
  const lastCol = headers.length;
  const sumRow = (label: string, value: string, bold = false) => {
    const r = ws.addRow([]);
    r.getCell(lastCol - 1).value = label;
    r.getCell(lastCol).value = Number(value);
    r.getCell(lastCol).numFmt = numFmt;
    if (bold) r.font = { bold: true };
  };
  sumRow(L.subtotal, v.totals.subtotal);
  for (const g of v.totals.vatGroups) sumRow(`${L.vat} ${g.rate}%`, g.vat);
  sumRow(`${L.total} (${cur})`, v.totals.total, true);
  ws.addRow([]);
  if (q.incoterm) ws.addRow([`${L.incoterm}: ${q.incoterm} ${q.incotermPlace} (Incoterms 2020)`]);
  if (q.paymentTerms) ws.addRow([`${L.payment}: ${q.paymentTerms}`]);
  if (q.deliveryTime) ws.addRow([`${L.delivery}: ${q.deliveryTime}`]);
  if (q.notes) ws.addRow([`${L.notes}: ${q.notes}`]);
  [6, 36, 14, 28, 8, 8, 16, 10, 18].slice(0, lastCol).forEach((w, i) => (ws.getColumn(i + 1).width = i === lastCol - 1 ? 18 : w));

  const buf = await wb.xlsx.writeBuffer();
  const name = `${q.quoteNo}${q.revision ? `-R${q.revision}` : ""}.xlsx`;
  return new Response(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
    },
  });
}
