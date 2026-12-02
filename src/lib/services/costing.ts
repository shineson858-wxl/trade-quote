import { and, desc, eq, isNull, lte, or, sql } from "drizzle-orm";
import Decimal from "decimal.js";
import type { DB } from "@/db";
import {
  brands,
  dealPrices,
  exchangeRates,
  importCostProfiles,
  pricingRules,
  products,
  purchasePrices,
  suppliers,
  type FxSnapshot,
} from "@/db/schema";
import {
  FxMissingError,
  isImported,
  landedCost,
  suggestedPrice,
  type Currency,
  type CustomerType,
  type FxRates,
  type ImportProfile,
} from "@/lib/pricing";

export const today = () => new Date().toISOString().slice(0, 10);

/** Latest rate per currency effective on or before `onDate`, locked into a quote. */
export async function fxSnapshot(db: DB, onDate = today()): Promise<FxSnapshot> {
  const rows = await db
    .selectDistinctOn([exchangeRates.currency], {
      currency: exchangeRates.currency,
      rate: exchangeRates.rateToVnd,
      date: exchangeRates.effectiveDate,
      source: exchangeRates.source,
    })
    .from(exchangeRates)
    .where(lte(exchangeRates.effectiveDate, onDate))
    .orderBy(exchangeRates.currency, desc(exchangeRates.effectiveDate), desc(exchangeRates.id));
  const rates: FxSnapshot["rates"] = { VND: "1" };
  let date = "";
  const sources = new Set<string>();
  for (const r of rows) {
    if (r.currency === "VND") continue;
    rates[r.currency] = r.rate;
    if (r.date > date) date = r.date;
    if (r.source) sources.add(r.source);
  }
  return { date: date || onDate, source: [...sources].join(", "), rates };
}

export async function findRule(db: DB, categoryId: number | null, customerType: CustomerType) {
  const rows = await db
    .select()
    .from(pricingRules)
    .where(
      and(
        eq(pricingRules.customerType, customerType),
        categoryId == null ? isNull(pricingRules.categoryId) : or(eq(pricingRules.categoryId, categoryId), isNull(pricingRules.categoryId)),
      ),
    );
  return rows.find((r) => r.categoryId === categoryId) ?? rows.find((r) => r.categoryId == null) ?? null;
}

export async function findImportProfile(db: DB, categoryId: number | null, origin: string): Promise<ImportProfile | null> {
  const rows = await db.select().from(importCostProfiles);
  const o = origin.toUpperCase();
  const score = (r: (typeof rows)[number]) => {
    const catOk = r.categoryId == null || r.categoryId === categoryId;
    const oriOk = r.originCountry == null || r.originCountry === "" || r.originCountry.toUpperCase() === o;
    if (!catOk || !oriOk) return -1;
    return (r.categoryId != null ? 2 : 0) + (r.originCountry ? 1 : 0);
  };
  const best = rows.map((r) => ({ r, s: score(r) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s)[0];
  return best ? best.r : null;
}

export type ProductCosting = {
  productId: number;
  brandName: string;
  description: string;
  spec: string;
  unit: string;
  vatRate: string;
  categoryId: number | null;
  purchasePriceId: number | null;
  supplierName: string | null;
  unitCost: string | null;
  breakdown: Record<string, string> | null;
  imported: boolean;
  costExpired: boolean;
  costFromWeb: boolean;
  noCost: boolean;
  fxMissing: Currency | null;
  suggestedPrice: string | null;
  markupPct: string | null;
  minMarginPct: string | null;
  lastDeal: { unitPrice: string; status: "quoted" | "won"; date: string } | null;
};

/** Product name as printed on the quote: "Tiếng Việt / 中文" for domestic, English for export. */
export function lineDescription(p: { nameZh: string; nameVi: string; nameEn: string }, language: string) {
  if (language === "en") return p.nameEn || p.nameZh || p.nameVi;
  return p.nameVi && p.nameZh ? `${p.nameVi} / ${p.nameZh}` : p.nameVi || p.nameZh;
}

/** Model and specification, shown in their own column. */
export function lineSpec(p: { model: string; spec: string }) {
  return [p.model, p.spec].filter(Boolean).join(" · ");
}

/** Cost, suggested price and last deal for one product on one quote. Prices are evaluated at the quote's locked rates. */
export async function costProduct(
  db: DB,
  args: {
    productId: number;
    customerId: number;
    customerType: CustomerType;
    currency: Currency;
    language: string;
    fx: FxRates;
    onDate?: string;
  },
): Promise<ProductCosting> {
  const onDate = args.onDate ?? today();
  const [p] = await db
    .select({ product: products, brandName: brands.name })
    .from(products)
    .innerJoin(brands, eq(brands.id, products.brandId))
    .where(eq(products.id, args.productId));
  if (!p) throw new Error(`product ${args.productId} not found`);
  const prod = p.product;

  // Latest price row per supplier.
  const prices = await db
    .selectDistinctOn([purchasePrices.supplierId], {
      pp: purchasePrices,
      supplierName: suppliers.name,
      supplierCountry: suppliers.country,
    })
    .from(purchasePrices)
    .innerJoin(suppliers, eq(suppliers.id, purchasePrices.supplierId))
    .where(and(eq(purchasePrices.productId, prod.id), lte(purchasePrices.validFrom, onDate)))
    .orderBy(purchasePrices.supplierId, desc(purchasePrices.validFrom), desc(purchasePrices.id));

  const rule = await findRule(db, prod.categoryId, args.customerType);
  let fxMissing: Currency | null = null;

  type Cand = { id: number; supplierName: string; cost: string; breakdown: Record<string, string>; imported: boolean; expired: boolean; web: boolean };
  const cands: Cand[] = [];
  for (const row of prices) {
    const imported = isImported(row.supplierCountry);
    const profile = imported ? await findImportProfile(db, prod.categoryId, row.supplierCountry) : null;
    try {
      const r = landedCost({
        purchase: {
          price: row.pp.price,
          currency: row.pp.currency,
          taxIncluded: row.pp.taxIncluded,
          incoterm: row.pp.incoterm,
          supplierCountry: row.supplierCountry,
        },
        productVatRate: prod.vatRate,
        productDutyPct: prod.importDutyPct,
        profile,
        fx: args.fx,
        quoteCurrency: args.currency,
      });
      cands.push({
        id: row.pp.id,
        supplierName: row.supplierName,
        cost: r.unitCost,
        breakdown: r.breakdown,
        imported: r.imported,
        expired: row.pp.validTo != null && row.pp.validTo < onDate,
        web: row.pp.sourceType === "web",
      });
    } catch (e) {
      if (e instanceof FxMissingError) fxMissing = e.currency;
      else throw e;
    }
  }
  // Valid prices first; among them the lowest landed cost. Expired prices only as a fallback reference.
  // Supplier documents beat AI web reference prices; web prices are used only when nothing else is valid.
  const tiers = [cands.filter((c) => !c.expired && !c.web), cands.filter((c) => !c.expired), cands];
  const pool = tiers.find((t) => t.length) ?? [];
  const best = pool.sort((a, b) => new Decimal(a.cost).cmp(b.cost))[0] ?? null;

  const [last] = await db
    .select({ unitPrice: dealPrices.unitPrice, status: dealPrices.status, createdAt: dealPrices.createdAt, currency: dealPrices.currency })
    .from(dealPrices)
    .where(and(eq(dealPrices.customerId, args.customerId), eq(dealPrices.productId, prod.id), eq(dealPrices.currency, args.currency)))
    .orderBy(sql`case when ${dealPrices.status} = 'won' then 0 else 1 end`, desc(dealPrices.createdAt), desc(dealPrices.id))
    .limit(1);

  return {
    productId: prod.id,
    brandName: p.brandName,
    description: lineDescription(prod, args.language),
    spec: lineSpec(prod),
    unit: prod.unit,
    vatRate: args.customerType === "domestic" ? prod.vatRate : "0",
    categoryId: prod.categoryId,
    purchasePriceId: best?.id ?? null,
    supplierName: best?.supplierName ?? null,
    unitCost: best?.cost ?? null,
    breakdown: best?.breakdown ?? null,
    imported: best?.imported ?? false,
    costExpired: best?.expired ?? false,
    costFromWeb: best?.web ?? false,
    noCost: !best,
    fxMissing,
    suggestedPrice: best && rule ? suggestedPrice(best.cost, rule.markupPct, args.currency) : null,
    markupPct: rule?.markupPct ?? null,
    minMarginPct: rule?.minMarginPct ?? null,
    lastDeal: last ? { unitPrice: last.unitPrice, status: last.status, date: last.createdAt.toISOString().slice(0, 10) } : null,
  };
}
