/** Master data writes. Every function checks the actor's role on the server. */
import { and, eq, isNull } from "drizzle-orm";
import Decimal from "decimal.js";
import bcrypt from "bcryptjs";
import type { DB } from "@/db";
import {
  auditLog,
  brands,
  costTasks,
  customers,
  exchangeRates,
  importCostProfiles,
  pricingRules,
  products,
  purchasePrices,
  suppliers,
  users,
} from "@/db/schema";
import { AppError, forbidden } from "@/lib/errors";
import {
  canEditFx,
  canEditMasterData,
  canEditPricingRules,
  canEditPurchasePrices,
  canManageUsers,
  canSeeSales,
  ROLES,
  type Role,
} from "@/lib/perm";
import type { Actor } from "./quotes";
import { CUSTOMER_TYPES, type CustomerType } from "@/lib/pricing";

const invalid = (msg: string) => new AppError("invalid", msg);
const s = (v: unknown) => (v == null ? "" : String(v).trim());
function dec(v: unknown, field: string, opts: { min?: number; allowEmpty?: boolean } = {}): string | null {
  const t = s(v).replace(/,/g, "");
  if (!t) {
    if (opts.allowEmpty) return null;
    throw invalid(`${field} 必填 / bắt buộc`);
  }
  let d: Decimal;
  try {
    d = new Decimal(t);
  } catch {
    throw invalid(`${field} 不是数字 / không phải số`);
  }
  if (!d.isFinite() || (opts.min != null && d.lt(opts.min))) throw invalid(`${field} 数值无效 / không hợp lệ`);
  return d.toString();
}
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

/** "100:40000; 500:38000" → quantity breaks, sorted by quantity. */
export function parseTiers(text: string): { minQty: string; price: string }[] | null {
  if (!text.trim()) return null;
  const tiers = text.split(/[;；\n]+/).map((t) => t.trim()).filter(Boolean).map((t) => {
    const m = t.match(/^([\d.,]+)\s*[:：=]\s*([\d.,]+)$/);
    if (!m) throw invalid(`阶梯价格式应为 数量:单价，例如 100:40000（${t}）`);
    return { minQty: dec(m[1], "阶梯数量", { min: 0 })!, price: dec(m[2], "阶梯单价", { min: 0.0001 })! };
  });
  return tiers.sort((a, b) => Number(a.minQty) - Number(b.minQty));
}

async function log(db: DB, actor: Actor, action: string, entity: string, entityId: number | null, detail?: unknown) {
  await db.insert(auditLog).values({ userId: actor.id, action, entity, entityId, detail: detail ?? null });
}

export async function ensureBrand(db: DB, name: string) {
  const n = name.trim();
  if (!n) throw invalid("品牌必填，必须是商品的实际品牌 / Thương hiệu là bắt buộc");
  const [b] = await db.select().from(brands).where(eq(brands.name, n));
  if (b) return b.id;
  const [nb] = await db.insert(brands).values({ name: n }).returning({ id: brands.id });
  return nb.id;
}

export async function saveProduct(db: DB, actor: Actor, f: Record<string, unknown>) {
  if (!canEditPurchasePrices(actor.role)) throw forbidden();
  const brandId = await ensureBrand(db, s(f.brand));
  const sku = s(f.sku);
  if (!sku) throw invalid("SKU 必填 / Mã hàng bắt buộc");
  if (!s(f.nameZh) && !s(f.nameVi)) throw invalid("品名必填 / Tên hàng bắt buộc");
  const values = {
    sku,
    brandId,
    categoryId: f.categoryId ? Number(f.categoryId) : null,
    model: s(f.model),
    nameZh: s(f.nameZh) || s(f.nameVi),
    nameVi: s(f.nameVi),
    nameEn: s(f.nameEn),
    spec: s(f.spec),
    unit: s(f.unit) || "cái",
    vatRate: dec(f.vatRate || "10", "增值税率 VAT", { min: 0 })!,
    hsCode: s(f.hsCode),
    importDutyPct: dec(f.importDutyPct, "关税 Thuế NK", { min: 0, allowEmpty: true }),
    aliases: s(f.aliases),
  };
  const id = f.id ? Number(f.id) : null;
  if (id) {
    await db.update(products).set(values).where(eq(products.id, id));
    await log(db, actor, "update", "product", id, values);
    return id;
  }
  const [p] = await db.insert(products).values(values).onConflictDoNothing().returning({ id: products.id });
  if (!p) throw invalid(`SKU ${sku} 已存在 / đã tồn tại`);
  await log(db, actor, "create", "product", p.id, values);
  return p.id;
}

export async function ensureSupplier(db: DB, name: string, country: string) {
  const n = name.trim();
  if (!n) throw invalid("供应商必填 / Nhà cung cấp bắt buộc");
  const [x] = await db.select().from(suppliers).where(eq(suppliers.name, n));
  if (x) return x.id;
  const [ns] = await db.insert(suppliers).values({ name: n, country: (country || "VN").toUpperCase() }).returning({ id: suppliers.id });
  return ns.id;
}

export async function savePurchasePrice(db: DB, actor: Actor, f: Record<string, unknown>) {
  if (!canEditPurchasePrices(actor.role)) throw forbidden();
  const productId = Number(f.productId);
  if (!productId) throw invalid("请选择商品 / Chọn hàng hóa");
  const supplierId = await ensureSupplier(db, s(f.supplier), s(f.supplierCountry));
  const currency = s(f.currency) || "VND";
  if (!["VND", "USD", "CNY"].includes(currency)) throw invalid("币种无效");
  const validFrom = s(f.validFrom) || new Date().toISOString().slice(0, 10);
  const validTo = s(f.validTo) || null;
  if (!isDate(validFrom) || (validTo && !isDate(validTo))) throw invalid("日期格式 YYYY-MM-DD");
  if (validTo && validTo < validFrom) throw invalid("有效期止早于起始 / Ngày hết hạn trước ngày bắt đầu");
  const [row] = await db
    .insert(purchasePrices)
    .values({
      productId,
      supplierId,
      price: dec(f.price, "采购单价 Đơn giá", { min: 0.0001 })!,
      currency: currency as "VND" | "USD" | "CNY",
      taxIncluded: f.taxIncluded === "on" || f.taxIncluded === true,
      incoterm: (s(f.incoterm) || "EXW").toUpperCase(),
      validFrom,
      validTo,
      sourceDoc: s(f.sourceDoc),
      note: s(f.note),
      moq: dec(f.moq, "起订量 MOQ", { min: 0, allowEmpty: true }),
      leadTimeDays: s(f.leadTimeDays) ? Number(dec(f.leadTimeDays, "供货周期", { min: 0 })) : null,
      tierPrices: parseTiers(s(f.tierPrices)),
      createdBy: actor.id,
    })
    .returning({ id: purchasePrices.id });
  // Any open "add a cost" task for this product is now done.
  await db.update(costTasks).set({ status: "done" }).where(and(eq(costTasks.productId, productId), eq(costTasks.status, "open")));
  await log(db, actor, "create", "purchase_price", row.id);
  return row.id;
}

export async function saveCustomer(db: DB, actor: Actor, f: Record<string, unknown>) {
  if (!canSeeSales(actor.role) || actor.role === "finance") throw forbidden();
  const type = s(f.type);
  if (!CUSTOMER_TYPES.includes(type as CustomerType)) throw invalid("客户类型无效");
  if (!s(f.code) || !s(f.name)) throw invalid("客户编码和名称必填 / Mã và tên khách hàng bắt buộc");
  const values = {
    code: s(f.code),
    name: s(f.name),
    type: type as CustomerType,
    taxCode: s(f.taxCode),
    address: s(f.address),
    contact: s(f.contact),
    defaultIncoterm: s(f.defaultIncoterm).toUpperCase(),
    defaultIncotermPlace: s(f.defaultIncotermPlace),
    paymentTerms: s(f.paymentTerms),
  };
  const id = f.id ? Number(f.id) : null;
  if (id) {
    await db.update(customers).set(values).where(eq(customers.id, id));
    return id;
  }
  const [c] = await db.insert(customers).values({ ...values, ownerUserId: actor.id }).onConflictDoNothing().returning({ id: customers.id });
  if (!c) throw invalid(`客户编码 ${values.code} 已存在`);
  return c.id;
}

export async function saveRule(db: DB, actor: Actor, f: Record<string, unknown>) {
  if (!canEditPricingRules(actor.role)) throw forbidden();
  const categoryId = f.categoryId ? Number(f.categoryId) : null;
  const customerType = s(f.customerType) as CustomerType;
  if (!CUSTOMER_TYPES.includes(customerType)) throw invalid("客户类型无效");
  const markupPct = dec(f.markupPct, "加价率", { min: 0 })!;
  const minMarginPct = dec(f.minMarginPct, "最低毛利率", { min: 0 })!;
  // A markup gives margin = markup / (1 + markup); a minimum margin above that would flag every suggested price.
  const implied = new Decimal(markupPct).div(new Decimal(100).add(markupPct)).mul(100);
  if (implied.lt(minMarginPct)) {
    throw invalid(`加价率 ${markupPct}% 对应毛利率仅 ${implied.toFixed(2)}%，低于最低毛利率 ${minMarginPct}%`);
  }
  const where = and(eq(pricingRules.customerType, customerType), categoryId == null ? isNull(pricingRules.categoryId) : eq(pricingRules.categoryId, categoryId));
  const [existing] = await db.select().from(pricingRules).where(where);
  if (existing) await db.update(pricingRules).set({ markupPct, minMarginPct }).where(eq(pricingRules.id, existing.id));
  else await db.insert(pricingRules).values({ categoryId, customerType, markupPct, minMarginPct });
  await log(db, actor, "save", "pricing_rule", existing?.id ?? null, { categoryId, customerType, markupPct, minMarginPct });
}

export async function deleteRule(db: DB, actor: Actor, id: number) {
  if (!canEditPricingRules(actor.role)) throw forbidden();
  await db.delete(pricingRules).where(eq(pricingRules.id, id));
}

export async function saveImportProfile(db: DB, actor: Actor, f: Record<string, unknown>) {
  if (!canEditPricingRules(actor.role)) throw forbidden();
  const values = {
    name: s(f.name) || "进口费用",
    categoryId: f.categoryId ? Number(f.categoryId) : null,
    originCountry: s(f.originCountry).toUpperCase() || null,
    freightPct: dec(f.freightPct || "0", "运费", { min: 0 })!,
    insurancePct: dec(f.insurancePct || "0", "保险", { min: 0 })!,
    dutyPct: dec(f.dutyPct || "0", "关税", { min: 0 })!,
    importVatPct: dec(f.importVatPct || "0", "进口增值税", { min: 0 })!,
    importVatInCost: f.importVatInCost === "on" || f.importVatInCost === true,
    clearancePct: dec(f.clearancePct || "0", "清关", { min: 0 })!,
    localDeliveryPct: dec(f.localDeliveryPct || "0", "送货", { min: 0 })!,
    otherPct: dec(f.otherPct || "0", "其他", { min: 0 })!,
  };
  const id = f.id ? Number(f.id) : null;
  if (id) await db.update(importCostProfiles).set(values).where(eq(importCostProfiles.id, id));
  else await db.insert(importCostProfiles).values(values);
  await log(db, actor, "save", "import_cost_profile", id, values);
}

export async function deleteImportProfile(db: DB, actor: Actor, id: number) {
  if (!canEditPricingRules(actor.role)) throw forbidden();
  await db.delete(importCostProfiles).where(eq(importCostProfiles.id, id));
}

export async function addFxRate(db: DB, actor: Actor, f: Record<string, unknown>) {
  if (!canEditFx(actor.role)) throw forbidden();
  const currency = s(f.currency);
  if (!["USD", "CNY"].includes(currency)) throw invalid("币种无效");
  const effectiveDate = s(f.effectiveDate) || new Date().toISOString().slice(0, 10);
  if (!isDate(effectiveDate)) throw invalid("日期格式 YYYY-MM-DD");
  await db.insert(exchangeRates).values({
    currency: currency as "USD" | "CNY",
    rateToVnd: dec(f.rateToVnd, "汇率", { min: 0.000001 })!,
    source: s(f.source),
    effectiveDate,
    createdBy: actor.id,
  });
}

export async function saveUser(db: DB, actor: Actor, f: Record<string, unknown>) {
  if (!canManageUsers(actor.role)) throw forbidden();
  const role = s(f.role) as Role;
  if (!ROLES.includes(role)) throw invalid("角色无效");
  // Only an admin can create or promote another admin.
  if (role === "admin" && actor.role !== "admin") throw forbidden();
  const password = s(f.password);
  const id = f.id ? Number(f.id) : null;
  if (id) {
    const [target] = await db.select().from(users).where(eq(users.id, id));
    if (!target) throw invalid("用户不存在");
    if (target.role === "admin" && actor.role !== "admin") throw forbidden();
    if (id === actor.id && (role !== actor.role || f.active !== "on")) throw invalid("不能修改自己的角色或停用自己");
    await db
      .update(users)
      .set({
        name: s(f.name) || target.name,
        role,
        active: f.active === "on",
        ...(password ? { passwordHash: await bcrypt.hash(password, 10) } : {}),
      })
      .where(eq(users.id, id));
    await log(db, actor, "update", "user", id, { role, active: f.active === "on", passwordChanged: !!password });
    return id;
  }
  if (password.length < 8) throw invalid("密码至少 8 位 / Mật khẩu ít nhất 8 ký tự");
  if (!s(f.username)) throw invalid("用户名必填");
  const [u] = await db
    .insert(users)
    .values({ username: s(f.username), name: s(f.name) || s(f.username), role, passwordHash: await bcrypt.hash(password, 10) })
    .onConflictDoNothing()
    .returning({ id: users.id });
  if (!u) throw invalid("用户名已存在");
  await log(db, actor, "create", "user", u.id, { role });
  return u.id;
}

export async function closeTask(db: DB, actor: Actor, id: number) {
  if (!canEditPurchasePrices(actor.role)) throw forbidden();
  await db.update(costTasks).set({ status: "done" }).where(eq(costTasks.id, id));
}

export { canEditMasterData };
