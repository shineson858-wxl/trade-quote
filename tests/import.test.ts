import { beforeEach, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { eq } from "drizzle-orm";
import { freshDb } from "./helpers";
import { buildTemplate, commitImport, parseWorkbook } from "@/lib/services/priceImport";
import { brands, products, purchasePrices, suppliers } from "@/db/schema";
import { matchInquiry, parseInquiry } from "@/lib/services/inquiry";

let ctx: Awaited<ReturnType<typeof freshDb>>;
beforeEach(async () => {
  ctx = await freshDb();
});

describe("price import", () => {
  it("round-trips the template", async () => {
    const buf = await buildTemplate();
    const { rows } = await parseWorkbook(buf);
    expect(rows).toHaveLength(1);
    expect(rows[0].errors).toEqual([]);
    const stats = await commitImport(ctx.db, ctx.seed.users.buyer.id, rows);
    expect(stats).toMatchObject({ prices: 1, productsUpdated: 1 });
  });

  it("reads a Vietnamese-style sheet with a title row, rejects rows without brand", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Báo giá");
    ws.addRow(["BÁO GIÁ VẬT TƯ THÁNG 11"]);
    ws.addRow(["STT", "Tên hàng", "Thương hiệu", "Quy cách", "ĐVT", "Đơn giá", "NCC", "Đã gồm VAT", "Hiệu lực đến"]);
    ws.addRow([1, "Van bi đồng DN25", "Minh Hòa", "DN25", "cái", "1.250.000", "Thiên An", "Y", "31/12/2099"]);
    ws.addRow([2, "Ống nhựa PPR 20", "", "PN10", "m", "18.000", "Thiên An", "Y", ""]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const { rows } = await parseWorkbook(buf);
    expect(rows).toHaveLength(2);
    expect(rows[0].errors).toEqual([]);
    expect(rows[0].values.price).toBe("1250000");
    expect(rows[0].values.validTo).toBe("2099-12-31");
    expect(rows[1].errors.join()).toContain("品牌");
    const stats = await commitImport(ctx.db, ctx.seed.users.buyer.id, rows);
    expect(stats).toMatchObject({ prices: 1, productsCreated: 1, brandsCreated: 1, skipped: 1 });
    const [b] = await ctx.db.select().from(brands).where(eq(brands.name, "Minh Hòa"));
    const [p] = await ctx.db.select().from(products).where(eq(products.brandId, b.id));
    expect(p.nameVi).toBe("Van bi đồng DN25");
    const pp = await ctx.db.select().from(purchasePrices).where(eq(purchasePrices.productId, p.id));
    expect(pp[0].taxIncluded).toBe(true);
    const [s] = await ctx.db.select().from(suppliers).where(eq(suppliers.id, pp[0].supplierId));
    expect(s.name).toBe("Thiên An");
    // Re-importing the same row replaces instead of duplicating.
    await commitImport(ctx.db, ctx.seed.users.buyer.id, (await parseWorkbook(buf)).rows);
    expect(await ctx.db.select().from(purchasePrices).where(eq(purchasePrices.productId, p.id))).toHaveLength(1);
  });
});

describe("inquiry parsing", () => {
  it("splits lines, quantities and units", () => {
    const r = parseInquiry("1. 铁40带丝弯头 200个\n2) Màn hình 24 inch SL: 5 cái\n- PLC S7-1200 x 2");
    expect(r).toEqual([
      { raw: "1. 铁40带丝弯头 200个", text: "铁40带丝弯头", qty: "200", unit: "个" },
      { raw: "2) Màn hình 24 inch SL: 5 cái", text: "Màn hình 24 inch", qty: "5", unit: "cái" },
      { raw: "- PLC S7-1200 x 2", text: "PLC S7-1200", qty: "2", unit: null },
    ]);
  });

  it("matches Chinese, Vietnamese and model names to products", async () => {
    const m = await matchInquiry(ctx.db, "铁40带丝弯头 200个\nmàn hình 24 inch 5 cái\nS7-1200 2 pcs\nbơm grundfos 1 cái");
    expect(m[0].candidates[0].sku).toBe("TP-CUT40");
    expect(m[1].candidates[0].sku).toBe("DELL-P2422H");
    expect(m[2].candidates[0].sku).toBe("SIE-S7-1200");
    expect(m[3].candidates[0].sku).toBe("GF-CR3-8");
  });
});

describe("待补品牌 list", () => {
  it("keeps rows without brand, fixes them in place, and counts them as reminders", async () => {
    const { listPending, fixPending, dropPending } = await import("@/lib/services/importPending");
    const { navBadges } = await import("@/lib/services/reminders");
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("x");
    ws.addRow(["Tên hàng", "Thương hiệu", "ĐVT", "Đơn giá", "NCC"]);
    ws.addRow(["Van bi DN25", "Minh Hòa", "cái", "120000", "Thiên An"]);
    ws.addRow(["Ống PPR 20", "", "m", "18000", "Thiên An"]);
    ws.addRow(["Co PPR 20", "", "cái", "5000", "Thiên An"]);
    const { rows } = await parseWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    const buyer = ctx.actor("buyer");
    const stats = await commitImport(ctx.db, buyer.id, rows, "excel", "test.xlsx");
    expect(stats).toMatchObject({ prices: 1, pending: 2 });
    let open = await listPending(ctx.db, buyer);
    expect(open).toHaveLength(2);
    expect((await navBadges(ctx.db, buyer))["/prices/pending"]).toBe(2);
    await expect(fixPending(ctx.db, buyer, open[0].id, {})).rejects.toMatchObject({ code: "invalid" });
    await fixPending(ctx.db, buyer, open[0].id, { brand: "Bình Minh" });
    await dropPending(ctx.db, buyer, open[1].id);
    open = await listPending(ctx.db, buyer);
    expect(open).toHaveLength(0);
    const [b] = await ctx.db.select().from(brands).where(eq(brands.name, "Bình Minh"));
    expect(b).toBeTruthy();
    await expect(listPending(ctx.db, ctx.actor("sales1"))).rejects.toMatchObject({ code: "forbidden" });
  });
});
