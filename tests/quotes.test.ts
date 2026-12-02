import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { freshDb } from "./helpers";
import { customers, dealPrices, costTasks, quotes } from "@/db/schema";
import {
  createQuote,
  decideQuote,
  getQuote,
  listQuotes,
  markOutcome,
  repriceQuote,
  reviseQuote,
  saveLines,
  submitQuote,
} from "@/lib/services/quotes";
import { costProduct } from "@/lib/services/costing";
import type { DB } from "@/db";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let db: DB;
beforeEach(async () => {
  ctx = await freshDb();
  db = ctx.db;
});

async function cust(code: string) {
  const [c] = await db.select().from(customers).where(eq(customers.code, code));
  return c;
}
const FX = { VND: "1", USD: "25400", CNY: "3550" };

describe("costing", () => {
  it("picks the cheapest valid supplier after landed cost and carries the brand", async () => {
    const c = await cust("C-VN01");
    const r = await costProduct(db, {
      productId: ctx.seed.products["ADV-IPC610"],
      customerId: c.id,
      customerType: "domestic",
      currency: "VND",
      language: "vi-zh",
      fx: FX,
    });
    expect(r.brandName).toBe("Advantech");
    expect(r.supplierName).toBe("Shenzhen Sample Trading");
    expect(r.unitCost).toBe("19063506.4610");
    expect(r.suggestedPrice).toBe("21923032");
    expect(r.description).toBe("Máy tính công nghiệp / 工控机");
    expect(r.spec).toBe("IPC-610L · i5/8G/256G SSD");
    expect(r.breakdown?.importVat).toBeDefined();
  });

  it("flags expired cost and missing cost", async () => {
    const c = await cust("C-VN01");
    const args = { customerId: c.id, customerType: "domestic" as const, currency: "VND" as const, language: "vi-zh", fx: FX };
    const tee = await costProduct(db, { ...args, productId: ctx.seed.products["TP-TEE16"] });
    expect(tee.costExpired).toBe(true);
    expect(tee.unitCost).toBe("6018.5185");
    const plc = await costProduct(db, { ...args, productId: ctx.seed.products["SIE-S7-1200"] });
    expect(plc.noCost).toBe(true);
    expect(plc.suggestedPrice).toBeNull();
  });
});

describe("quote flow", () => {
  it("sales never receives cost; on-margin quote finalizes directly and records deal prices", async () => {
    const sales = ctx.actor("sales1");
    const c = await cust("C-VN01");
    const q = await createQuote(db, sales, { customerId: c.id });
    expect(q.currency).toBe("VND");
    const pid = ctx.seed.products["TP-CUT40"];
    const v = await saveLines(db, sales, q.id, [{ productId: pid, description: "x", unit: "cái", qty: "10", unitPrice: "60000", vatRate: "8" }]);
    const line = v.lines[0];
    expect(line.unitCost).toBeUndefined();
    expect(line.marginPct).toBeUndefined();
    expect(line.costBreakdown).toBeUndefined();
    expect(line.marginOk).toBe(true);
    expect(JSON.stringify(v)).not.toContain("41666"); // net cost 45000/1.08
    expect(await submitQuote(db, sales, q.id)).toBe("finalized");
    const deals = await db.select().from(dealPrices).where(eq(dealPrices.quoteId, q.id));
    expect(deals).toHaveLength(1);
    const r = await costProduct(db, { productId: pid, customerId: c.id, customerType: "domestic", currency: "VND", language: "vi-zh", fx: FX });
    expect(r.lastDeal?.unitPrice).toBe("60000.0000");
  });

  it("below-minimum line needs a reason and manager approval; manager sees cost and margin", async () => {
    const sales = ctx.actor("sales1");
    const mgr = ctx.actor("manager");
    const c = await cust("C-VN01");
    const q = await createQuote(db, sales, { customerId: c.id });
    const v = await saveLines(db, sales, q.id, [
      { productId: ctx.seed.products["TP-CUT40"], description: "x", unit: "cái", qty: "10", unitPrice: "45000" },
    ]);
    expect(v.lines[0].marginOk).toBe(false);
    await expect(submitQuote(db, sales, q.id)).rejects.toMatchObject({ code: "reason_required" });
    expect(await submitQuote(db, sales, q.id, "competitor lower")).toBe("pending_approval");
    await expect(decideQuote(db, sales, q.id, true)).rejects.toMatchObject({ code: "forbidden" });
    const mv = await getQuote(db, mgr, q.id);
    expect(mv.lines[0].unitCost).toBe("41666.6667");
    expect(mv.lines[0].marginPct).toBe("7.41");
    await decideQuote(db, mgr, q.id, true, "ok");
    const [after] = await db.select().from(quotes).where(eq(quotes.id, q.id));
    expect(after.status).toBe("finalized");
    await expect(decideQuote(db, mgr, q.id, true)).rejects.toMatchObject({ code: "conflict" });
  });

  it("concurrent decisions: exactly one wins", async () => {
    const sales = ctx.actor("sales1");
    const mgr = ctx.actor("manager");
    const c = await cust("C-VN01");
    const q = await createQuote(db, sales, { customerId: c.id });
    await saveLines(db, sales, q.id, [{ productId: ctx.seed.products["TP-CUT40"], description: "x", unit: "cái", qty: "1", unitPrice: "40000" }]);
    await submitQuote(db, sales, q.id, "reason");
    const res = await Promise.allSettled([decideQuote(db, mgr, q.id, true), decideQuote(db, mgr, q.id, false)]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const deals = await db.select().from(dealPrices).where(eq(dealPrices.quoteId, q.id));
    expect(deals.length).toBeLessThanOrEqual(1);
  });

  it("validation blocks empty price, finalized quotes are locked, revisions keep the number", async () => {
    const sales = ctx.actor("sales1");
    const c = await cust("C-VN01");
    const q = await createQuote(db, sales, { customerId: c.id });
    const plc = ctx.seed.products["SIE-S7-1200"];
    await saveLines(db, sales, q.id, [{ productId: plc, description: "PLC", unit: "cái", qty: "1", unitPrice: "" }]);
    await expect(submitQuote(db, sales, q.id)).rejects.toMatchObject({ code: "invalid" });
    await saveLines(db, sales, q.id, [{ productId: plc, description: "PLC", unit: "cái", qty: "1", unitPrice: "9.000.000" }]);
    expect(await submitQuote(db, sales, q.id)).toBe("finalized");
    expect(await db.select().from(costTasks)).toHaveLength(1);
    await expect(saveLines(db, sales, q.id, [])).rejects.toMatchObject({ code: "conflict" });
    const rev = await reviseQuote(db, sales, q.id);
    expect(rev.revision).toBe(1);
    expect(rev.quoteNo).toBe(q.quoteNo);
    await markOutcome(db, sales, q.id, true);
    const deals = await db.select().from(dealPrices).where(eq(dealPrices.quoteId, q.id));
    expect(deals[0].status).toBe("won");
    expect(deals[0].unitPrice).toBe("9000000.0000");
  });

  it("export quote is USD with no VAT; DDP needs approval", async () => {
    const sales = ctx.actor("sales1");
    const c = await cust("C-EX01");
    const q = await createQuote(db, sales, { customerId: c.id });
    expect(q.currency).toBe("USD");
    expect(q.incoterm).toBe("FOB");
    const v = await saveLines(
      db,
      sales,
      q.id,
      [{ productId: ctx.seed.products["GF-CR3-8"], description: "pump", unit: "pcs", qty: "2", unitPrice: "2000" }],
      { incoterm: "DDP" },
    );
    expect(v.totals.vatTotal).toBe("0.00");
    expect(v.lines[0].vatRate).toBe("0");
    await expect(submitQuote(db, sales, q.id)).rejects.toMatchObject({ code: "reason_required" });
  });

  it("visibility: sales sees only own quotes; buyer sees no quotes", async () => {
    const c = await cust("C-VN01");
    await createQuote(db, ctx.actor("sales1"), { customerId: c.id });
    expect(await listQuotes(db, ctx.actor("sales2"))).toHaveLength(0);
    expect(await listQuotes(db, ctx.actor("manager"))).toHaveLength(1);
    await expect(listQuotes(db, ctx.actor("buyer"))).rejects.toMatchObject({ code: "forbidden" });
    const [q] = await listQuotes(db, ctx.actor("sales1"));
    await expect(getQuote(db, ctx.actor("sales2"), q.id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("a line not linked to a branded product cannot be submitted", async () => {
    const sales = ctx.actor("sales1");
    const c = await cust("C-VN01");
    const q = await createQuote(db, sales, { customerId: c.id });
    await saveLines(db, sales, q.id, [{ productId: null, description: "Van bướm DN100", unit: "cái", qty: "3", unitPrice: "1500000" }]);
    await expect(submitQuote(db, sales, q.id)).rejects.toMatchObject({ code: "invalid" });
  });

  it("qty 200 round-trips unchanged; a VND price may use dot thousands, a quantity may not", async () => {
    const sales = ctx.actor("sales1");
    const c = await cust("C-VN01");
    const q = await createQuote(db, sales, { customerId: c.id });
    const pid = ctx.seed.products["TP-CUT40"];
    let v = await saveLines(db, sales, q.id, [{ productId: pid, description: "x", unit: "cái", qty: "200", unitPrice: "54.167" }]);
    expect(v.lines[0].qty).toBe("200");
    expect(v.lines[0].unitPrice).toBe("54167");
    // Saving again what the page received must not change anything (was: 200.000 read as 200000).
    v = await saveLines(db, sales, q.id, v.lines.map((l) => ({ ...l, qty: "200.000", unitPrice: l.unitPrice })));
    expect(v.lines[0].qty).toBe("200");
    v = await saveLines(db, sales, q.id, [{ productId: pid, description: "x", unit: "cái", qty: "1.5", unitPrice: "60000" }]);
    expect(v.lines[0].qty).toBe("1.5");
  });

  it("reprice resets to the suggested price at the latest rates", async () => {
    const sales = ctx.actor("sales1");
    const c = await cust("C-VN01");
    const q = await createQuote(db, sales, { customerId: c.id });
    await saveLines(db, sales, q.id, [{ productId: ctx.seed.products["ADV-IPC610"], description: "old", unit: "bộ", qty: "1", unitPrice: "1" }]);
    const v = await repriceQuote(db, sales, q.id, true);
    expect(v.lines[0].unitPrice).toBe("21923032");
    expect(v.lines[0].description).toBe("Máy tính công nghiệp / 工控机");
    expect(v.lines[0].spec).toBe("IPC-610L · i5/8G/256G SSD");
    expect(v.lines[0].brandName).toBe("Advantech");
  });
});

describe("PRD V1.4", () => {
  it("export to China: USD, no VAT, FCA Hữu Nghị, Chinese-English, falls back to the export rule", async () => {
    const sales = ctx.actor("sales1");
    const [c] = await db.insert(customers).values({ code: "C-CN01", name: "深圳样例公司", type: "export_cn" }).returning();
    const q = await createQuote(db, sales, { customerId: c.id });
    expect(q.currency).toBe("USD");
    expect(q.language).toBe("zh-en");
    expect(q.incoterm).toBe("FCA");
    expect(q.incotermPlace).toContain("友谊关");
    const v = await saveLines(db, sales, q.id, [{ productId: ctx.seed.products["ADV-IPC610"], description: "x", unit: "set", qty: "1", unitPrice: "1000" }]);
    expect(v.lines[0].vatRate).toBe("0");
    const cost = await costProduct(db, { productId: ctx.seed.products["ADV-IPC610"], customerId: c.id, customerType: "export_cn", currency: "USD", language: "zh-en", fx: FX });
    expect(cost.description).toBe("工控机 / Industrial PC");
    expect(cost.suggestedPrice).not.toBeNull();
    expect(v.totals.vatTotal).toBe("0.00");
  });

  it("quantity breaks pick the purchase price for the quoted quantity", async () => {
    const { priceForQty } = await import("@/lib/services/costing");
    const tiers = [{ minQty: "100", price: "40000" }, { minQty: "500", price: "38000" }];
    expect(priceForQty("45000", tiers, "10")).toBe("45000");
    expect(priceForQty("45000", tiers, "100")).toBe("40000");
    expect(priceForQty("45000", tiers, "800")).toBe("38000");
  });

  it("flags lines whose supply lead time misses the customer's date", async () => {
    const { lateRisk } = await import("@/lib/services/quotes");
    expect(lateRisk("2026-12-10", 14, "2026-12-01")).toBe(true);
    expect(lateRisk("2026-12-20", 14, "2026-12-01")).toBe(false);
    expect(lateRisk(null, 14, "2026-12-01")).toBe(false);
  });

  it("minimum margin uses (price − cost) ÷ price with the 10% default", async () => {
    const sales = ctx.actor("sales1");
    const c = await cust("C-VN01");
    const q = await createQuote(db, sales, { customerId: c.id });
    // cost 41666.67: 46000 → 9.42% (below 10%), 47000 → 11.35% (ok)
    let v = await saveLines(db, sales, q.id, [{ productId: ctx.seed.products["TP-CUT40"], description: "x", unit: "cái", qty: "1", unitPrice: "46000" }]);
    expect(v.lines[0].marginOk).toBe(false);
    v = await saveLines(db, sales, q.id, [{ productId: ctx.seed.products["TP-CUT40"], description: "x", unit: "cái", qty: "1", unitPrice: "47000" }]);
    expect(v.lines[0].marginOk).toBe(true);
  });
});
