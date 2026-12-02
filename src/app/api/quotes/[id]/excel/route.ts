import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import Decimal from "decimal.js";
import { getDb } from "@/db";
import { currentUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { getQuote } from "@/lib/services/quotes";
import { company, conditions, docLabels } from "@/lib/quoteDoc";
import { EXPORTABLE } from "@/lib/labels";

const branding = (f: string) => {
  const p = path.join(process.cwd(), "data", "branding", f);
  return fs.existsSync(p) ? p : null;
};

/** Excel copy of a finalized quote, laid out like the company's existing quotation template. */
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
  const headers = [L.item, L.description, L.spec, L.brand, L.unit, L.qty, `${L.price} (${cur})`, ...(domestic ? [`${L.vat} %`] : []), `${L.amount} (${cur})`];
  const lastCol = headers.length;
  const thin = { style: "thin" as const };
  const box = { top: thin, bottom: thin, left: thin, right: thin };

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Báo giá", { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  [6, 30, 30, 14, 9, 10, 16, 8, 18].slice(0, lastCol).forEach((w, i) => (ws.getColumn(i + 1).width = w));

  // Header: logo on the left, company block to the right (rows 1-5).
  const logo = branding("logo.png");
  if (logo) ws.addImage(wb.addImage({ filename: logo, extension: "png" }), { tl: { col: 0.2, row: 0.1 }, ext: { width: 95, height: 75 } });
  const companyLines = [
    [c.name, c.nameZh].filter(Boolean).join(" "),
    c.taxCode ? `Mã số thuế (Tax code): ${c.taxCode}` : "",
    `Địa chỉ: ${c.address}`,
    [c.email && `Email: ${c.email}`, c.phone && `Điện thoại: ${c.phone}`].filter(Boolean).join("    "),
    c.bank,
  ];
  companyLines.forEach((t, i) => {
    const cell = ws.getCell(i + 1, 3);
    cell.value = t;
    if (i === 0) cell.font = { bold: true, size: 12, color: { argb: "FF0C4A6E" } };
  });
  ws.mergeCells(7, 1, 7, lastCol);
  const title = ws.getCell(7, 1);
  title.value = L.title;
  title.font = { bold: true, size: 16 };
  title.alignment = { horizontal: "center" };

  // Customer and quotation info (rows 9-13).
  const date = (q.finalizedAt ?? q.createdAt).toISOString().slice(0, 10).split("-").reverse().join(".");
  const info: [string, string, string, string][] = [
    [L.customerInfo, "", L.quoteInfo, ""],
    [L.to, v.customer.name, L.date, date],
    [L.address, v.customer.address, L.no, `${q.quoteNo}${q.revision ? `-R${q.revision}` : ""}`],
    [L.contact, v.customer.contact, L.quoter, v.salesName],
    ["MST / Tax code", v.customer.taxCode, L.validUntil, q.validUntil.split("-").reverse().join(".")],
  ];
  info.forEach((r, i) => {
    const row = 9 + i;
    ws.getCell(row, 1).value = r[0];
    ws.getCell(row, 3).value = r[1];
    ws.getCell(row, lastCol - 2).value = r[2];
    ws.getCell(row, lastCol).value = r[3];
    if (i === 0) ws.getRow(row).font = { bold: true };
  });
  ws.getCell(15, 1).value = L.intro;

  // Lines.
  const hr = ws.getRow(17);
  headers.forEach((h, i) => {
    const cell = hr.getCell(i + 1);
    cell.value = h;
    cell.font = { bold: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
    cell.border = box;
    cell.alignment = { wrapText: true, vertical: "middle", horizontal: "center" };
  });
  let r = 18;
  for (const l of v.lines) {
    const amount = new Decimal(l.qty).mul(l.unitPrice ?? 0).toDecimalPlaces(cur === "VND" ? 0 : 2).toNumber();
    const vals = [l.lineNo, l.description, l.spec, l.brandName, l.unit, Number(l.qty), Number(l.unitPrice ?? 0), ...(domestic ? [Number(l.vatRate)] : []), amount];
    const row = ws.getRow(r++);
    vals.forEach((val, i) => {
      const cell = row.getCell(i + 1);
      cell.value = val;
      cell.border = box;
      cell.alignment = { wrapText: true, vertical: "top" };
    });
    row.getCell(7).numFmt = numFmt;
    row.getCell(lastCol).numFmt = numFmt;
  }
  const total = (label: string, value: string, bold = false) => {
    const row = ws.getRow(r++);
    ws.mergeCells(row.number, 1, row.number, lastCol - 1);
    row.getCell(1).value = label;
    row.getCell(1).alignment = { horizontal: "right" };
    row.getCell(lastCol).value = Number(value);
    row.getCell(lastCol).numFmt = numFmt;
    row.getCell(1).border = box;
    row.getCell(lastCol).border = box;
    if (bold) row.font = { bold: true };
  };
  total(L.subtotalLong, v.totals.subtotal, true);
  for (const g of v.totals.vatGroups) total(`${L.vat} ${g.rate}%`, g.vat);
  total(`${L.totalLong} (${cur})`, v.totals.total, true);

  // Terms and signatures.
  r++;
  ws.getCell(r++, 1).value = L.conditions;
  ws.getCell(r - 1, 1).font = { bold: true };
  conditions(q, q.language).forEach((t, i) => (ws.getCell(r++, 1).value = `${i + 1}) ${t}`));
  r++;
  ws.getCell(r, 2).value = L.signCustomer;
  ws.getCell(r, lastCol - 2).value = L.signSeller;
  ws.getRow(r).font = { bold: true };
  const stamp = branding("stamp.png");
  if (c.stamp && stamp) ws.addImage(wb.addImage({ filename: stamp, extension: "png" }), { tl: { col: lastCol - 3, row: r }, ext: { width: 170, height: 160 } });

  const buf = await wb.xlsx.writeBuffer();
  const name = `${q.quoteNo}${q.revision ? `-R${q.revision}` : ""}.xlsx`;
  return new Response(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
    },
  });
}
