import { describe, expect, it } from "vitest";
import { formatMoney, isBelowMin, landedCost, marginPct, quoteTotals, suggestedPrice } from "@/lib/pricing";

const profile = {
  freightPct: "5",
  insurancePct: "0.3",
  dutyPct: "5",
  importVatPct: "10",
  importVatInCost: true,
  clearancePct: "1.5",
  localDeliveryPct: "1",
  otherPct: "0.5",
};
const fx = { VND: "1", USD: "25400", CNY: "3550" };

describe("landed cost", () => {
  it("adds every import cost for an FOB purchase from abroad", () => {
    const r = landedCost({
      purchase: { price: "620", currency: "USD", taxIncluded: false, incoterm: "FOB", supplierCountry: "TW" },
      productVatRate: "10",
      profile,
      fx,
      quoteCurrency: "VND",
    });
    expect(r.imported).toBe(true);
    expect(r.breakdown.goods).toBe("15748000.0000");
    expect(r.breakdown.freight).toBe("787400.0000");
    expect(r.breakdown.insurance).toBe("49606.2000");
    expect(r.breakdown.cif).toBe("16585006.2000");
    expect(r.breakdown.duty).toBe("829250.3100");
    expect(r.breakdown.importVat).toBe("1741425.6510");
    expect(r.unitCost).toBe("19653232.3470");
  });

  it("product duty overrides the profile and CIF purchase skips freight and insurance", () => {
    const r = landedCost({
      purchase: { price: "100", currency: "USD", taxIncluded: false, incoterm: "CIF", supplierCountry: "DK" },
      productVatRate: "10",
      productDutyPct: "0",
      profile,
      fx,
      quoteCurrency: "USD",
    });
    expect(r.breakdown.freight).toBe("0.0000");
    expect(r.breakdown.insurance).toBe("0.0000");
    expect(r.breakdown.duty).toBe("0.0000");
    // 100 + VAT 10 + clearance 1.5 + delivery 1 + other 0.5
    expect(r.unitCost).toBe("113.0000");
  });

  it("DDP purchase and domestic supplier carry no import costs; tax-included price is netted", () => {
    const ddp = landedCost({
      purchase: { price: "100", currency: "USD", taxIncluded: false, incoterm: "DDP", supplierCountry: "CN" },
      productVatRate: "10", profile, fx, quoteCurrency: "USD",
    });
    expect(ddp.unitCost).toBe("100.0000");
    const vn = landedCost({
      purchase: { price: "108000", currency: "VND", taxIncluded: true, incoterm: "DAP", supplierCountry: "VN" },
      productVatRate: "8", profile, fx, quoteCurrency: "VND",
    });
    expect(vn.imported).toBe(false);
    expect(vn.unitCost).toBe("100000.0000");
  });

  it("import VAT can be excluded when it is reclaimable", () => {
    const r = landedCost({
      purchase: { price: "100", currency: "USD", taxIncluded: false, incoterm: "CIF", supplierCountry: "DE" },
      productVatRate: "10", profile: { ...profile, importVatInCost: false, dutyPct: "0" }, fx, quoteCurrency: "USD",
    });
    expect(r.unitCost).toBe("103.0000");
  });
});

describe("price and margin", () => {
  it("rounds VND to whole dong and USD to cents", () => {
    expect(suggestedPrice("19063506.461", "25", "VND")).toBe("23829383");
    expect(suggestedPrice("113", "20", "USD")).toBe("135.60");
  });
  it("margin is on selling price", () => {
    expect(marginPct("125", "100")).toBe("20.00");
    expect(isBelowMin("110", "100", "10")).toBe(true); // 9.09%
    expect(isBelowMin("112", "100", "10")).toBe(false); // 10.71%
    expect(isBelowMin("112", null, "10")).toBe(false);
  });
  it("domestic totals group VAT 8% and 10% separately", () => {
    const t = quoteTotals(
      [
        { qty: "2", unitPrice: "100000", vatRate: "10" },
        { qty: "3", unitPrice: "50000", vatRate: "8" },
        { qty: "1", unitPrice: "1000", vatRate: "10" },
      ],
      "VND",
      true,
    );
    expect(t.subtotal).toBe("351000");
    expect(t.vatGroups).toEqual([
      { rate: "8", base: "150000", vat: "12000" },
      { rate: "10", base: "201000", vat: "20100" },
    ]);
    expect(t.total).toBe("383100");
    const ex = quoteTotals([{ qty: "3", unitPrice: "135.6", vatRate: "10" }], "USD", false);
    expect(ex).toMatchObject({ subtotal: "406.80", vatTotal: "0.00", total: "406.80" });
  });
  it("formats VN and EN money", () => {
    expect(formatMoney("1234567", "VND")).toBe("1.234.567");
    expect(formatMoney("1234567", "USD")).toBe("1,234,567.00");
  });
});
