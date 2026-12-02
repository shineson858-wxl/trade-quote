/**
 * Pure pricing math. All money math happens here in decimal arithmetic, never in the LLM and never in the browser.
 *
 * Landed cost for an imported product (supplier outside VN), per unit, in the quote currency:
 *   goods      = purchase price (net of VAT if it was tax-included), converted at the locked rate
 *   freight    = goods × freightPct                      (skipped when bought CFR/CPT/CIF/CIP/DAP/DPU/DDP)
 *   insurance  = (goods + freight) × insurancePct        (skipped when bought CIF/CIP/DAP/DPU/DDP)
 *   CIF        = goods + freight + insurance
 *   duty       = CIF × dutyPct (product's own duty % wins over the profile)
 *   importVat  = (CIF + duty) × importVatPct             (only if the profile counts it in cost)
 *   clearance  = CIF × clearancePct    (customs broker, Form E/CO, inspection)
 *   delivery   = CIF × localDeliveryPct (skipped when bought DAP/DPU/DDP)
 *   other      = CIF × otherPct
 *   landed     = CIF + duty + importVat + clearance + delivery + other
 * A DDP purchase already includes every import cost, so landed = goods.
 * Domestic supplier (VN): landed = goods.
 *
 * Suggested price = landed × (1 + markup%), VND rounded to whole dong, USD/CNY to 2 decimals.
 * Gross margin   = (price − landed) ÷ price.
 */
import Decimal from "decimal.js";

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export type Currency = "VND" | "USD" | "CNY";
export type CustomerType = "domestic" | "export" | "epe" | "export_cn";
export const CUSTOMER_TYPES: CustomerType[] = ["domestic", "export", "epe", "export_cn"];
/** Only domestic sales carry Vietnamese output VAT and are quoted in VND. */
export const isDomestic = (t: CustomerType) => t === "domestic";

export type ImportProfile = {
  freightPct: string;
  insurancePct: string;
  dutyPct: string;
  importVatPct: string;
  importVatInCost: boolean;
  clearancePct: string;
  localDeliveryPct: string;
  otherPct: string;
};

export type PurchaseInput = {
  price: string;
  currency: Currency;
  taxIncluded: boolean;
  incoterm: string;
  supplierCountry: string;
};

export type FxRates = Partial<Record<Currency, string>>; // VND per 1 unit

export type CostResult = {
  imported: boolean;
  unitCost: string;
  breakdown: Record<string, string>;
};

const NO_FREIGHT = new Set(["CFR", "CPT", "CIF", "CIP", "DAP", "DPU", "DDP"]);
const NO_INSURANCE = new Set(["CIF", "CIP", "DAP", "DPU", "DDP"]);
const NO_LOCAL_DELIVERY = new Set(["DAP", "DPU", "DDP"]);

export class FxMissingError extends Error {
  constructor(public currency: Currency) {
    super(`No exchange rate for ${currency}`);
  }
}

export function convert(amount: Decimal.Value, from: Currency, to: Currency, fx: FxRates): Decimal {
  const a = new Decimal(amount);
  if (from === to) return a;
  const rate = (c: Currency) => {
    if (c === "VND") return new Decimal(1);
    const r = fx[c];
    if (!r) throw new FxMissingError(c);
    return new Decimal(r);
  };
  return a.mul(rate(from)).div(rate(to));
}

export function isImported(supplierCountry: string) {
  const c = (supplierCountry || "VN").trim().toUpperCase();
  return c !== "VN" && c !== "VIETNAM";
}

const pct = (v: string | null | undefined) => new Decimal(v || 0).div(100);

export function landedCost(opts: {
  purchase: PurchaseInput;
  productVatRate: string;
  productDutyPct?: string | null;
  profile?: ImportProfile | null;
  fx: FxRates;
  quoteCurrency: Currency;
}): CostResult {
  const { purchase, fx, quoteCurrency } = opts;
  let net = new Decimal(purchase.price);
  if (purchase.taxIncluded) net = net.div(new Decimal(1).add(pct(opts.productVatRate)));
  const goods = convert(net, purchase.currency, quoteCurrency, fx);
  const imported = isImported(purchase.supplierCountry);
  const term = (purchase.incoterm || "EXW").trim().toUpperCase();

  if (!imported || term === "DDP") {
    return { imported, unitCost: goods.toFixed(4), breakdown: { goods: goods.toFixed(4) } };
  }

  const p: ImportProfile = opts.profile ?? {
    freightPct: "0",
    insurancePct: "0",
    dutyPct: "0",
    importVatPct: "0",
    importVatInCost: false,
    clearancePct: "0",
    localDeliveryPct: "0",
    otherPct: "0",
  };
  const freight = NO_FREIGHT.has(term) ? new Decimal(0) : goods.mul(pct(p.freightPct));
  const insurance = NO_INSURANCE.has(term) ? new Decimal(0) : goods.add(freight).mul(pct(p.insurancePct));
  const cif = goods.add(freight).add(insurance);
  const dutyPct = opts.productDutyPct != null && opts.productDutyPct !== "" ? opts.productDutyPct : p.dutyPct;
  const duty = cif.mul(pct(dutyPct));
  const importVat = p.importVatInCost ? cif.add(duty).mul(pct(p.importVatPct)) : new Decimal(0);
  const clearance = cif.mul(pct(p.clearancePct));
  const delivery = NO_LOCAL_DELIVERY.has(term) ? new Decimal(0) : cif.mul(pct(p.localDeliveryPct));
  const other = cif.mul(pct(p.otherPct));
  const landed = cif.add(duty).add(importVat).add(clearance).add(delivery).add(other);

  const f = (d: Decimal) => d.toFixed(4);
  return {
    imported,
    unitCost: f(landed),
    breakdown: {
      goods: f(goods),
      freight: f(freight),
      insurance: f(insurance),
      cif: f(cif),
      dutyPct: new Decimal(dutyPct || 0).toString(),
      duty: f(duty),
      importVat: f(importVat),
      clearance: f(clearance),
      delivery: f(delivery),
      other: f(other),
      landed: f(landed),
    },
  };
}

export function roundPrice(v: Decimal.Value, currency: Currency): Decimal {
  const d = new Decimal(v);
  return currency === "VND" ? d.toDecimalPlaces(0) : d.toDecimalPlaces(2);
}

export function suggestedPrice(unitCost: string, markupPct: string, currency: Currency): string {
  const p = roundPrice(new Decimal(unitCost).mul(new Decimal(1).add(pct(markupPct))), currency);
  return currency === "VND" ? p.toFixed(0) : p.toFixed(2);
}

/** Gross margin % on selling price, or null when unknown. */
export function marginPct(unitPrice: string | null | undefined, unitCost: string | null | undefined): string | null {
  if (!unitPrice || !unitCost) return null;
  const price = new Decimal(unitPrice);
  if (price.lte(0)) return null;
  return price.sub(unitCost).div(price).mul(100).toFixed(2);
}

export function isBelowMin(unitPrice: string | null | undefined, unitCost: string | null | undefined, minMarginPct: string | null | undefined): boolean {
  const m = marginPct(unitPrice, unitCost);
  if (m == null || minMarginPct == null) return false;
  return new Decimal(m).lt(minMarginPct);
}

export type TotalsLine = { qty: string; unitPrice: string | null; vatRate: string };

export function lineAmount(qty: string, unitPrice: string | null, currency: Currency): Decimal {
  return roundPrice(new Decimal(qty || 0).mul(unitPrice || 0), currency);
}

/** Domestic quotes group VAT by rate (8% and 10% listed separately); export quotes carry no Vietnamese VAT. */
export function quoteTotals(lines: TotalsLine[], currency: Currency, withVat: boolean) {
  let subtotal = new Decimal(0);
  const byRate = new Map<string, { base: Decimal; vat: Decimal }>();
  for (const l of lines) {
    const amt = lineAmount(l.qty, l.unitPrice, currency);
    subtotal = subtotal.add(amt);
    if (withVat) {
      const key = new Decimal(l.vatRate || 0).toString();
      const g = byRate.get(key) ?? { base: new Decimal(0), vat: new Decimal(0) };
      g.base = g.base.add(amt);
      byRate.set(key, g);
    }
  }
  const vatGroups = [...byRate.entries()]
    .map(([rate, g]) => ({ rate, base: g.base, vat: roundPrice(g.base.mul(pct(rate)), currency) }))
    .filter((g) => !g.base.isZero())
    .sort((a, b) => Number(a.rate) - Number(b.rate));
  const vatTotal = vatGroups.reduce((s, g) => s.add(g.vat), new Decimal(0));
  const dp = currency === "VND" ? 0 : 2;
  return {
    subtotal: subtotal.toFixed(dp),
    vatGroups: vatGroups.map((g) => ({ rate: g.rate, base: g.base.toFixed(dp), vat: g.vat.toFixed(dp) })),
    vatTotal: vatTotal.toFixed(dp),
    total: subtotal.add(vatTotal).toFixed(dp),
  };
}

/** Domestic: 1.234.567 ; export: 1,234,567.00 */
export function formatMoney(v: string | number | null | undefined, currency: Currency): string {
  if (v == null || v === "") return "";
  const d = new Decimal(v);
  if (currency === "VND") {
    const s = d.toDecimalPlaces(0).abs().toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    return (d.isNeg() ? "-" : "") + s;
  }
  const [i, f] = d.abs().toFixed(2).split(".");
  return (d.isNeg() ? "-" : "") + i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + f;
}

export function formatQty(v: string | null | undefined): string {
  if (!v) return "";
  return new Decimal(v).toString();
}
