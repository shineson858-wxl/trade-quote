/**
 * Sample data for development and tests. Markup rates, margins, import costs and prices here are PLACEHOLDERS
 * until the company supplies real figures. Never run the demo seed against the production database.
 */
import bcrypt from "bcryptjs";
import type { DB } from "@/db";
import {
  brands,
  categories,
  customers,
  exchangeRates,
  importCostProfiles,
  pricingRules,
  products,
  purchasePrices,
  suppliers,
  users,
} from "@/db/schema";
import type { Role } from "@/lib/perm";

export const DEMO_PASSWORD = "demo1234";

export async function seedDemo(db: DB, opts: { today?: string } = {}) {
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const lastYear = String(Number(today.slice(0, 4)) - 1) + today.slice(4);
  const nextYear = String(Number(today.slice(0, 4)) + 1) + today.slice(4);
  const hash = await bcrypt.hash(DEMO_PASSWORD, 8);
  const mk = (username: string, name: string, role: Role) => ({ username, name, role, passwordHash: hash });
  const u = await db
    .insert(users)
    .values([
      mk("admin", "系统管理员", "admin"),
      mk("manager", "负责人 Quản lý", "manager"),
      mk("sales1", "业务员 Lan", "sales"),
      mk("sales2", "业务员 Minh", "sales"),
      mk("buyer", "采购员 Hùng", "buyer"),
      mk("finance", "财务 Mai", "finance"),
    ])
    .returning();
  const byName = Object.fromEntries(u.map((x) => [x.username, x]));

  const cats = await db
    .insert(categories)
    .values([
      { code: "IPC", nameZh: "工控机", nameVi: "Máy tính công nghiệp", nameEn: "Industrial PC" },
      { code: "MON", nameZh: "显示器", nameVi: "Màn hình", nameEn: "Monitor" },
      { code: "PIPE", nameZh: "管件阀门", nameVi: "Ống, phụ kiện và van", nameEn: "Pipes, fittings & valves" },
      { code: "WATER", nameZh: "水处理设备", nameVi: "Thiết bị xử lý nước", nameEn: "Water treatment" },
    ])
    .returning();
  const cat = Object.fromEntries(cats.map((c) => [c.code, c.id]));

  const br = await db
    .insert(brands)
    .values([
      { name: "Advantech", country: "TW" },
      { name: "Dell", country: "CN" },
      { name: "Tiền Phong", country: "VN" },
      { name: "Grundfos", country: "DK" },
      { name: "Siemens", country: "DE" },
    ])
    .returning();
  const brand = Object.fromEntries(br.map((b) => [b.name, b.id]));

  const sup = await db
    .insert(suppliers)
    .values([
      { name: "Thiên An", country: "VN", contact: "sample" },
      { name: "Shenzhen Sample Trading", country: "CN", contact: "sample" },
      { name: "Advantech Taiwan", country: "TW", contact: "sample" },
      { name: "Grundfos Distributor DK", country: "DK", contact: "sample" },
    ])
    .returning();
  const s = Object.fromEntries(sup.map((x) => [x.name, x.id]));

  const prods = await db
    .insert(products)
    .values([
      { sku: "ADV-IPC610", categoryId: cat.IPC, brandId: brand.Advantech, model: "IPC-610L", nameZh: "工控机", nameVi: "Máy tính công nghiệp", nameEn: "Industrial PC", spec: "i5/8G/256G SSD", unit: "bộ", vatRate: "10", hsCode: "8471.50", aliases: "工控机|ipc610|IPC-610" },
      { sku: "DELL-P2422H", categoryId: cat.MON, brandId: brand.Dell, model: "P2422H", nameZh: "显示器 24 寸", nameVi: "Màn hình 24 inch", nameEn: "24-inch monitor", spec: "1920x1080 IPS", unit: "cái", vatRate: "10", hsCode: "8528.52", aliases: "显示器|monitor 24|màn hình 24" },
      { sku: "TP-CUT40", categoryId: cat.PIPE, brandId: brand["Tiền Phong"], model: "", nameZh: "铁带丝弯头 40", nameVi: "Cút thép ren 40mm", nameEn: "Threaded steel elbow 40mm", spec: "DN40", unit: "cái", vatRate: "8", aliases: "铁40带丝弯头|弯头40|cút ren 40" },
      { sku: "TP-TEE16", categoryId: cat.PIPE, brandId: brand["Tiền Phong"], model: "", nameZh: "塑料三通 φ16", nameVi: "Tê nhựa φ16", nameEn: "Plastic tee φ16", spec: "PPR φ16", unit: "cái", vatRate: "8", aliases: "三通16|tê 16|tê nhựa 16" },
      { sku: "GF-CR3-8", categoryId: cat.WATER, brandId: brand.Grundfos, model: "CR 3-8", nameZh: "立式多级泵", nameVi: "Bơm trục đứng đa tầng", nameEn: "Vertical multistage pump", spec: "1.1kW 380V", unit: "cái", vatRate: "10", hsCode: "8413.70", importDutyPct: "0", aliases: "水泵|grundfos pump|bơm grundfos" },
      { sku: "SIE-S7-1200", categoryId: cat.IPC, brandId: brand.Siemens, model: "6ES7214-1AG40", nameZh: "PLC S7-1200", nameVi: "Bộ PLC S7-1200", nameEn: "PLC S7-1200 CPU 1214C", spec: "DC/DC/DC", unit: "cái", vatRate: "10", hsCode: "8537.10", aliases: "plc|s7-1200|1214c" },
    ])
    .returning();
  const p = Object.fromEntries(prods.map((x) => [x.sku, x.id]));

  await db.insert(purchasePrices).values([
    { productId: p["ADV-IPC610"], supplierId: s["Advantech Taiwan"], price: "620", currency: "USD", incoterm: "FOB", validFrom: lastYear, validTo: nextYear, sourceDoc: "Advantech quotation (sample)" },
    { productId: p["ADV-IPC610"], supplierId: s["Shenzhen Sample Trading"], price: "4600", currency: "CNY", incoterm: "EXW", validFrom: lastYear, validTo: nextYear, sourceDoc: "Supplier quote (sample)" },
    { productId: p["DELL-P2422H"], supplierId: s["Shenzhen Sample Trading"], price: "980", currency: "CNY", incoterm: "FOB", validFrom: lastYear, validTo: nextYear, sourceDoc: "Supplier quote (sample)" },
    { productId: p["TP-CUT40"], supplierId: s["Thiên An"], price: "45000", currency: "VND", taxIncluded: true, incoterm: "DAP", validFrom: lastYear, validTo: nextYear, sourceDoc: "Báo giá Thiên An (sample)" },
    // Expired on purpose: shows the "cost expired" warning.
    { productId: p["TP-TEE16"], supplierId: s["Thiên An"], price: "6500", currency: "VND", taxIncluded: true, incoterm: "DAP", validFrom: lastYear, validTo: lastYear, sourceDoc: "Báo giá Thiên An (sample)" },
    { productId: p["GF-CR3-8"], supplierId: s["Grundfos Distributor DK"], price: "1150", currency: "USD", incoterm: "CIF", validFrom: lastYear, validTo: nextYear, sourceDoc: "Grundfos PI (sample)" },
    // SIE-S7-1200 intentionally has no purchase price: shows "no cost reference".
  ]);

  // Company defaults (2026-12-02): markup 15%, minimum gross margin 10% of the selling price.
  await db.insert(pricingRules).values([
    { categoryId: null, customerType: "domestic", markupPct: "15", minMarginPct: "10" },
    { categoryId: null, customerType: "export", markupPct: "15", minMarginPct: "10" },
    { categoryId: null, customerType: "epe", markupPct: "15", minMarginPct: "10" },
    { categoryId: null, customerType: "export_cn", markupPct: "15", minMarginPct: "10" },
  ]);

  await db.insert(importCostProfiles).values([
    { name: "默认进口 Default import", freightPct: "5", insurancePct: "0.3", dutyPct: "5", importVatPct: "10", importVatInCost: true, clearancePct: "1.5", localDeliveryPct: "1", otherPct: "0.5" },
    { name: "中国进口 (Form E) China import", originCountry: "CN", freightPct: "3", insurancePct: "0.3", dutyPct: "0", importVatPct: "10", importVatInCost: true, clearancePct: "1.5", localDeliveryPct: "1", otherPct: "0.5" },
  ]);

  await db.insert(exchangeRates).values([
    { currency: "USD", rateToVnd: "25400", source: "Vietcombank (sample)", effectiveDate: today },
    { currency: "CNY", rateToVnd: "3550", source: "Vietcombank (sample)", effectiveDate: today },
  ]);

  await db.insert(customers).values([
    { code: "C-VN01", name: "Công ty TNHH Sample Việt Nam", type: "domestic", taxCode: "0100000000", address: "Hà Nội", paymentTerms: "Thanh toán 100% trong 30 ngày", ownerUserId: byName.sales1.id },
    { code: "C-EX01", name: "Sample Export Buyer Ltd", type: "export", address: "Singapore", defaultIncoterm: "FOB", defaultIncotermPlace: "Hai Phong Port", paymentTerms: "30% T/T in advance, 70% before shipment", ownerUserId: byName.sales1.id },
    { code: "C-EPE01", name: "Sample EPE Factory Co., Ltd", type: "epe", address: "Bac Ninh", defaultIncoterm: "DAP", defaultIncotermPlace: "Buyer's factory, Bac Ninh", paymentTerms: "Net 30 days", ownerUserId: byName.sales2.id },
  ]);

  return { users: byName, products: p, suppliers: s, categories: cat };
}

/** Production bootstrap: one admin account only. */
export async function seedAdmin(db: DB, password: string) {
  const hash = await bcrypt.hash(password, 10);
  await db.insert(users).values({ username: "admin", name: "系统管理员", role: "admin", passwordHash: hash }).onConflictDoNothing();
}
