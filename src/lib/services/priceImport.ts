/**
 * Excel import of purchase price sheets. Two steps: preview (parse + validate, nothing written) and commit (one transaction).
 * Every row must name the product's actual brand. Unknown brands, categories and suppliers are created; products are
 * matched by SKU (or generated from brand + model + name when SKU is blank).
 */
import ExcelJS from "exceljs";
import { and, eq } from "drizzle-orm";
import Decimal from "decimal.js";
import type { DB } from "@/db";
import { auditLog, brands, categories, importPending, products, purchasePrices, suppliers } from "@/db/schema";
import { norm } from "./inquiry";

export const COLUMNS = [
  { key: "sku", header: "SKU / Mã hàng", aliases: ["sku", "ma hang", "编码", "商品编码", "code", "item code", "货号"] },
  { key: "brand", header: "品牌 / Thương hiệu *", aliases: ["品牌", "thuong hieu", "brand", "hang sx", "hang san xuat", "nhan hieu"] },
  { key: "model", header: "型号 / Model", aliases: ["型号", "model", "ma model", "kieu"] },
  { key: "nameZh", header: "中文品名", aliases: ["中文品名", "品名", "名称", "商品名称", "ten tieng trung"] },
  { key: "nameVi", header: "Tên hàng (VI)", aliases: ["ten hang", "ten hang hoa", "ten san pham", "tieng viet", "越南语品名", "ten hang vi"] },
  { key: "nameEn", header: "Name (EN)", aliases: ["name", "description", "english name", "英文品名", "name en"] },
  { key: "spec", header: "规格 / Quy cách", aliases: ["规格", "quy cach", "thong so", "spec", "specification"] },
  { key: "unit", header: "单位 / ĐVT", aliases: ["单位", "dvt", "don vi", "don vi tinh", "unit", "uom"] },
  { key: "category", header: "类别 / Nhóm", aliases: ["类别", "分类", "nhom", "nhom hang", "loai", "category"] },
  { key: "vatRate", header: "增值税率 % / VAT %", aliases: ["增值税率", "税率", "vat", "thue suat", "thue gtgt", "vat rate"] },
  { key: "hsCode", header: "HS 编码 / Mã HS", aliases: ["hs", "hs code", "ma hs", "hs编码"] },
  { key: "dutyPct", header: "进口关税 % / Thuế NK %", aliases: ["进口关税", "关税", "thue nk", "thue nhap khau", "import duty", "duty"] },
  { key: "supplier", header: "供应商 / Nhà cung cấp *", aliases: ["供应商", "nha cung cap", "ncc", "supplier", "vendor"] },
  { key: "supplierCountry", header: "供应商国家 / Quốc gia NCC", aliases: ["供应商国家", "国家", "quoc gia", "country", "xuat xu ncc"] },
  { key: "price", header: "采购单价 / Đơn giá mua *", aliases: ["采购单价", "单价", "采购价", "don gia", "don gia mua", "gia mua", "unit price", "price", "gia"] },
  { key: "currency", header: "币种 / Tiền tệ", aliases: ["币种", "tien te", "loai tien", "currency", "ccy"] },
  { key: "taxIncluded", header: "含税 Y/N / Đã gồm VAT", aliases: ["含税", "da gom vat", "gom vat", "bao gom vat", "tax included", "incl vat"] },
  { key: "incoterm", header: "贸易术语 / Điều kiện giao", aliases: ["贸易术语", "dieu kien giao", "incoterm", "incoterms", "dkgh"] },
  { key: "validFrom", header: "有效期起 / Hiệu lực từ", aliases: ["有效期起", "生效日期", "hieu luc tu", "tu ngay", "valid from"] },
  { key: "validTo", header: "有效期止 / Hiệu lực đến", aliases: ["有效期止", "有效期", "截止日期", "hieu luc den", "den ngay", "valid to", "valid until"] },
  { key: "sourceDoc", header: "来源单据 / Chứng từ", aliases: ["来源单据", "来源", "chung tu", "nguon", "source", "source doc", "so bao gia"] },
  { key: "moq", header: "起订量 / MOQ", aliases: ["起订量", "最小起订量", "moq", "sl toi thieu", "so luong toi thieu"] },
  { key: "leadTimeDays", header: "供货周期(天) / Thời gian cung ứng", aliases: ["供货周期", "交货期", "货期", "lead time", "thoi gian cung ung", "thoi gian giao"] },
] as const;

type Key = (typeof COLUMNS)[number]["key"];
export type ImportRow = { rowNo: number; values: Partial<Record<Key, string>>; errors: string[]; warnings: string[] };

export async function buildTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Prices");
  ws.addRow(COLUMNS.map((c) => c.header));
  ws.addRow([
    "ADV-IPC610", "Advantech", "IPC-610L", "工控机", "Máy tính công nghiệp", "Industrial PC", "i5/8G/256G", "bộ", "工控机",
    "10", "8471.50", "", "Advantech Taiwan", "TW", "620", "USD", "N", "FOB", "2026-01-01", "2026-12-31", "Quotation AQ-001",
  ]);
  ws.getRow(1).font = { bold: true };
  ws.columns.forEach((c) => (c.width = 18));
  const help = wb.addWorksheet("说明 Hướng dẫn");
  [
    ["* 为必填 / * là bắt buộc。品牌必须是商品的实际品牌 / Thương hiệu phải là thương hiệu thực tế."],
    ["币种 / Tiền tệ: VND, USD, CNY（空白按 VND）"],
    ["供应商国家 / Quốc gia: VN = 国内采购，其他（CN、TW、DE…）= 进口，报价时自动加运费、保险、关税、进口增值税、清关、送货"],
    ["贸易术语 / Điều kiện giao: EXW/FOB 加运费保险；CIF 不加；DDP 视为已含全部进口费用"],
    ["日期格式 / Định dạng ngày: 2026-12-31；有效期止可空 / có thể để trống"],
  ].forEach((r) => help.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("result" in v && v.result != null) return cellText(v.result as ExcelJS.CellValue);
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("text" in v) return String(v.text);
    return "";
  }
  return String(v).trim();
}

function mapHeader(h: string): Key | null {
  const n = norm(h.replace(/\*/g, ""));
  if (!n) return null;
  for (const c of COLUMNS) {
    if (norm(c.header.replace(/\*/g, "")) === n) return c.key;
  }
  for (const c of COLUMNS) {
    if (c.aliases.some((a) => norm(a) === n)) return c.key;
  }
  for (const c of COLUMNS) {
    if (c.aliases.some((a) => norm(a).length > 2 && n.includes(norm(a)))) return c.key;
  }
  return null;
}

function parseDate(s: string | undefined): string | null {
  if (!s) return null;
  const t = s.trim();
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/); // VN dd/mm/yyyy
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

function parseNum(s: string | undefined): string | null {
  if (!s) return null;
  let t = s.replace(/\s/g, "").replace(/[^\d.,-]/g, "");
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else t = t.replace(/,/g, "");
  try {
    const d = new Decimal(t);
    return d.isFinite() ? d.toString() : null;
  } catch {
    return null;
  }
}

export async function parseWorkbook(buf: ArrayBuffer | Buffer): Promise<{ rows: ImportRow[]; unmapped: string[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) return { rows: [], unmapped: [] };
  // Header row = first row within the first 10 that maps at least 3 columns.
  let headerRow = 1;
  let map: (Key | null)[] = [];
  for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
    const vals = (ws.getRow(r).values as ExcelJS.CellValue[]).slice(1).map(cellText);
    const m = vals.map(mapHeader);
    if (m.filter(Boolean).length >= 3) {
      headerRow = r;
      map = m;
      break;
    }
  }
  const headerVals = (ws.getRow(headerRow).values as ExcelJS.CellValue[]).slice(1).map(cellText);
  const unmapped = headerVals.filter((h, i) => h && !map[i]);
  const rows: ImportRow[] = [];
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const vals = (ws.getRow(r).values as ExcelJS.CellValue[]).slice(1).map(cellText);
    if (vals.every((v) => !v)) continue;
    const values: ImportRow["values"] = {};
    map.forEach((k, i) => {
      if (k && vals[i] && !values[k]) values[k] = vals[i];
    });
    rows.push(validateRow(r, values));
  }
  return { rows, unmapped };
}

export function validateRow(rowNo: number, v: ImportRow["values"]): ImportRow {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!v.brand) errors.push("缺少品牌 / Thiếu thương hiệu");
  if (!v.nameZh && !v.nameVi && !v.nameEn) errors.push("缺少品名 / Thiếu tên hàng");
  if (!v.supplier) errors.push("缺少供应商 / Thiếu nhà cung cấp");
  const price = parseNum(v.price);
  if (!price || Number(price) <= 0) errors.push("采购单价无效 / Đơn giá không hợp lệ");
  else v.price = price;
  const cur = (v.currency || "VND").toUpperCase().replace("RMB", "CNY").replace("VNĐ", "VND").replace("VNĐ", "VND");
  if (!["VND", "USD", "CNY"].includes(cur)) errors.push(`币种不支持 / Tiền tệ không hỗ trợ: ${v.currency}`);
  v.currency = cur;
  const from = v.validFrom ? parseDate(v.validFrom) : new Date().toISOString().slice(0, 10);
  if (!from) errors.push("有效期起格式错误 / Ngày hiệu lực sai");
  else v.validFrom = from;
  if (v.validTo) {
    const to = parseDate(v.validTo);
    if (!to) errors.push("有效期止格式错误 / Ngày hết hạn sai");
    else {
      v.validTo = to;
      if (from && to < from) errors.push("有效期止早于起始 / Ngày hết hạn trước ngày bắt đầu");
      if (to < new Date().toISOString().slice(0, 10)) warnings.push("价格已过期 / Giá đã hết hạn");
    }
  }
  if (v.vatRate) {
    const r = parseNum(v.vatRate.replace("%", ""));
    if (r == null) errors.push("税率无效 / VAT không hợp lệ");
    else v.vatRate = Number(r) < 1 && Number(r) > 0 ? String(Number(r) * 100) : r;
  }
  if (v.dutyPct) {
    const r = parseNum(v.dutyPct.replace("%", ""));
    if (r == null) errors.push("关税无效 / Thuế NK không hợp lệ");
    else v.dutyPct = r;
  }
  v.supplierCountry = (v.supplierCountry || "VN").toUpperCase().slice(0, 2) === "VI" ? "VN" : (v.supplierCountry || "VN").toUpperCase();
  if (!v.sku) warnings.push("无 SKU，将按品牌+型号+品名自动生成 / Không có SKU, sẽ tự tạo");
  return { rowNo, values: v, errors, warnings };
}

export function autoSku(v: ImportRow["values"]) {
  const base = norm([v.brand, v.model || v.nameEn || v.nameVi || v.nameZh, v.spec].filter(Boolean).join(" "))
    .toUpperCase()
    .replace(/\s+/g, "-")
    .slice(0, 60);
  return base || "SKU";
}

const truthy = (s?: string) => !!s && /^(y|yes|1|true|是|含|có|co|x)$/i.test(s.trim());

export async function commitImport(
  db: DB,
  userId: number,
  rows: ImportRow[],
  sourceType: "excel" | "ai_doc" = "excel",
  /** When set, rows with errors are kept in the "待补品牌 / to fix" list under this batch name. */
  pendingBatch?: string,
) {
  const good = rows.filter((r) => r.errors.length === 0);
  const bad = rows.filter((r) => r.errors.length > 0);
  const stats = { prices: 0, productsCreated: 0, productsUpdated: 0, brandsCreated: 0, suppliersCreated: 0, skipped: bad.length, pending: 0 };

  await db.transaction(async (tx) => {
    const brandCache = new Map<string, number>();
    const supCache = new Map<string, number>();
    const catCache = new Map<string, number>();
    for (const { values: v } of good) {
      const bKey = v.brand!.trim();
      let brandId = brandCache.get(bKey.toLowerCase());
      if (!brandId) {
        const [b] = await tx.select().from(brands).where(eq(brands.name, bKey));
        if (b) brandId = b.id;
        else {
          [{ id: brandId }] = await tx.insert(brands).values({ name: bKey }).returning({ id: brands.id });
          stats.brandsCreated++;
        }
        brandCache.set(bKey.toLowerCase(), brandId);
      }
      const sKey = v.supplier!.trim();
      let supplierId = supCache.get(sKey.toLowerCase());
      if (!supplierId) {
        const [s] = await tx.select().from(suppliers).where(eq(suppliers.name, sKey));
        if (s) supplierId = s.id;
        else {
          [{ id: supplierId }] = await tx.insert(suppliers).values({ name: sKey, country: v.supplierCountry || "VN" }).returning({ id: suppliers.id });
          stats.suppliersCreated++;
        }
        supCache.set(sKey.toLowerCase(), supplierId);
      }
      let categoryId: number | null = null;
      if (v.category) {
        const cKey = v.category.trim();
        categoryId = catCache.get(cKey) ?? null;
        if (!categoryId) {
          const all = await tx.select().from(categories);
          const hit = all.find((c) => [c.code, c.nameZh, c.nameVi, c.nameEn].some((x) => x && norm(x) === norm(cKey)));
          categoryId = hit
            ? hit.id
            : (await tx.insert(categories).values({ code: cKey.toUpperCase().slice(0, 20), nameZh: cKey }).returning({ id: categories.id }))[0].id;
          catCache.set(cKey, categoryId);
        }
      }
      const sku = v.sku?.trim() || autoSku(v);
      const [existing] = await tx.select().from(products).where(eq(products.sku, sku));
      let productId: number;
      const fields = {
        brandId,
        ...(categoryId ? { categoryId } : {}),
        ...(v.model ? { model: v.model } : {}),
        ...(v.nameZh ? { nameZh: v.nameZh } : {}),
        ...(v.nameVi ? { nameVi: v.nameVi } : {}),
        ...(v.nameEn ? { nameEn: v.nameEn } : {}),
        ...(v.spec ? { spec: v.spec } : {}),
        ...(v.unit ? { unit: v.unit } : {}),
        ...(v.vatRate ? { vatRate: v.vatRate } : {}),
        ...(v.hsCode ? { hsCode: v.hsCode } : {}),
        ...(v.dutyPct ? { importDutyPct: v.dutyPct } : {}),
      };
      if (existing) {
        productId = existing.id;
        await tx.update(products).set(fields).where(eq(products.id, productId));
        stats.productsUpdated++;
      } else {
        [{ id: productId }] = await tx
          .insert(products)
          .values({ sku, nameZh: v.nameZh || v.nameVi || v.nameEn || sku, ...fields })
          .returning({ id: products.id });
        stats.productsCreated++;
      }
      // Same product + supplier + start date: replace instead of duplicating.
      await tx
        .delete(purchasePrices)
        .where(and(eq(purchasePrices.productId, productId), eq(purchasePrices.supplierId, supplierId), eq(purchasePrices.validFrom, v.validFrom!)));
      await tx.insert(purchasePrices).values({
        productId,
        supplierId,
        price: v.price!,
        currency: v.currency as "VND" | "USD" | "CNY",
        taxIncluded: truthy(v.taxIncluded),
        incoterm: (v.incoterm || (v.supplierCountry === "VN" ? "DAP" : "EXW")).toUpperCase(),
        validFrom: v.validFrom!,
        validTo: v.validTo || null,
        sourceDoc: v.sourceDoc || "Excel import",
        sourceType,
        moq: v.moq ? (parseNum(v.moq) ?? null) : null,
        leadTimeDays: v.leadTimeDays && parseNum(v.leadTimeDays) ? Math.round(Number(parseNum(v.leadTimeDays))) : null,
        createdBy: userId,
      });
      stats.prices++;
    }
    await tx.insert(auditLog).values({ userId, action: "import_prices", entity: "purchase_prices", detail: stats });
  });
  // Only after the good rows are stored: keep the rest for fixing.
  if (pendingBatch && bad.length) {
    await db.insert(importPending).values(bad.map((r) => ({ batch: pendingBatch, rowNo: r.rowNo, values: r.values as Record<string, string>, errors: r.errors, createdBy: userId })));
    stats.pending = bad.length;
  }
  return stats;
}

/** Map an AI-read supplier quotation to import rows, validated exactly like an Excel import. */
export function rowsFromSupplierQuote(q: import("./ai").SupplierQuote, fileName: string): ImportRow[] {
  return q.items.map((it, i) =>
    validateRow(i + 1, {
      brand: it.brand ?? undefined,
      model: it.model ?? undefined,
      nameZh: it.nameLanguage === "zh" ? it.name : undefined,
      nameVi: it.nameLanguage === "vi" ? it.name : undefined,
      nameEn: it.nameLanguage === "en" ? it.name : undefined,
      spec: it.spec ?? undefined,
      unit: it.unit ?? undefined,
      hsCode: it.hsCode ?? undefined,
      supplier: q.supplier.name ?? undefined,
      supplierCountry: q.supplier.country ?? undefined,
      price: it.unitPrice ?? undefined,
      currency: q.currency ?? undefined,
      taxIncluded: q.pricesIncludeVat == null ? undefined : q.pricesIncludeVat ? "Y" : "N",
      incoterm: q.incoterm ?? undefined,
      validFrom: q.quoteDate ?? undefined,
      validTo: q.validUntil ?? undefined,
      sourceDoc: [q.documentNo, fileName].filter(Boolean).join(" · "),
    }),
  );
}

/** Excel report of rows that could not be imported, with the reasons, for the buyers to fix in their sheets. */
export async function buildErrorReport(rows: { batch: string; rowNo: number; values: Record<string, string>; errors: string[] }[]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("导入问题 Lỗi nhập");
  ws.addRow(["批次 Lô", "原表行号 Dòng", "问题 Lỗi", ...COLUMNS.map((c) => c.header)]).font = { bold: true };
  for (const r of rows) ws.addRow([r.batch, r.rowNo, r.errors.join("；"), ...COLUMNS.map((c) => r.values[c.key] ?? "")]);
  ws.columns.forEach((c, i) => (c.width = i === 2 ? 40 : 16));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
