import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { freshDb } from "./helpers";
import { customers, purchasePrices, quotes } from "@/db/schema";
import type { AiBackend, Extraction } from "@/lib/services/ai";
import { inquiryBlocks } from "@/lib/services/ai";
import { buildDraft, createQuoteFromDraft } from "@/lib/services/autofill";
import { commitImport, rowsFromSupplierQuote } from "@/lib/services/priceImport";
import { checkOffers, saveWebPrice, searchWebPrices, signOffer, type WebBackend } from "@/lib/services/webPrice";
import { products } from "@/db/schema";
import { costProduct } from "@/lib/services/costing";
import { getQuote } from "@/lib/services/quotes";

let ctx: Awaited<ReturnType<typeof freshDb>>;
beforeEach(async () => {
  ctx = await freshDb();
});

// Seeded purchase prices that must never appear in anything sent to the model.
const SECRET_PRICES = ["620", "4600", "980", "45000", "6500", "1150"];
const noSecret = (s: string) => SECRET_PRICES.every((p) => !new RegExp(`\\b${p}\\b`).test(s));

function fakeBackend(ex: Extraction, pickFn?: (prompt: string) => { line: number; productId: number | null }[]) {
  const sent: string[] = [];
  const backend: AiBackend = {
    async extract(blocks) {
      sent.push(JSON.stringify(blocks));
      return ex;
    },
    async pick(prompt) {
      sent.push(prompt);
      return { picks: pickFn ? pickFn(prompt) : [] };
    },
  };
  return { backend, sent };
}

const extraction: Extraction = {
  customer: { company: "CÔNG TY TNHH SAMPLE VIỆT NAM", contact: "Ms Hoa", taxCode: null },
  lines: [
    { item: "Cút thép ren", brand: "Tiền Phong", model: null, spec: "40mm", qty: "200", unit: "cái" },
    { item: "màn hình", brand: "Dell", model: "P2422H", spec: null, qty: "5", unit: "cái" },
    { item: "bộ điều khiển lập trình", brand: "Siemens", model: null, spec: "CPU 1214C", qty: "2", unit: "cái" },
    { item: "van bướm", brand: "Wafer", model: null, spec: "DN100", qty: "3", unit: "cái" },
  ],
  deliveryTime: "2 tuần",
  requiredDate: "2099-01-15",
  deliveryPlace: "Bắc Ninh",
  incoterm: null,
  paymentTerms: null,
  missing: ["蝶阀材质未说明"],
};

describe("AI quote pre-fill", () => {
  it("extracts, matches locally, lets AI pick only among offered candidates, and never sends prices", async () => {
    const siemens = ctx.seed.products["SIE-S7-1200"];
    const { backend, sent } = fakeBackend(extraction, (prompt) => {
      // Model tries to answer with an id that was not offered for line 4 → must be ignored.
      const out = [{ line: 4, productId: ctx.seed.products["ADV-IPC610"] }];
      if (prompt.includes(`[${siemens}]`)) out.push({ line: 3, productId: siemens });
      return out;
    });
    const d = await buildDraft(ctx.db, { text: "please quote", files: [] }, backend);
    expect(d.source).toBe("ai");
    const [c] = await ctx.db.select().from(customers).where(eq(customers.code, "C-VN01"));
    expect(d.customerId).toBe(c.id);
    expect(d.lines[0].productId).toBe(ctx.seed.products["TP-CUT40"]);
    expect(d.lines[1].productId).toBe(ctx.seed.products["DELL-P2422H"]);
    expect(d.lines[2].productId).toBe(siemens);
    expect(d.lines[2].matchedBy).toBe("ai");
    expect(d.lines[3].productId).toBeNull();
    for (const s of sent) expect(noSecret(s)).toBe(true);
  });

  it("creates the quote from the reviewed draft with system prices, delivery and open questions", async () => {
    const { backend } = fakeBackend(extraction);
    const d = await buildDraft(ctx.db, { text: "x", files: [] }, backend);
    const id = await createQuoteFromDraft(ctx.db, ctx.actor("sales1"), {
      customerId: d.customerId!,
      inquiryText: "x",
      lines: d.lines.map((l) => ({ productId: l.productId, item: l.item, qty: l.qty, unit: l.unit })),
      deliveryTime: d.deliveryTime,
      deliveryPlace: d.deliveryPlace,
      missing: d.missing,
    });
    const v = await getQuote(ctx.db, ctx.actor("sales1"), id);
    expect(v.lines[0].unitPrice).toBe("47917");
    expect(v.lines[0].qty).toBe("200");
    expect(v.quote.deliveryTime).toBe("2 tuần");
    // Open questions are internal: kept off the customer copy.
    expect(v.quote.internalNotes).toContain("蝶阀材质未说明");
    expect(v.quote.notes).not.toContain("蝶阀材质未说明");
  });

  it("puts files into the request as document / image / text blocks", () => {
    const b = inquiryBlocks("hello", [
      { kind: "pdf", name: "a.pdf", base64: "AAA" },
      { kind: "image", name: "b.png", mime: "image/png", base64: "BBB" },
      { kind: "text", name: "c.xlsx", text: "row" },
    ]);
    expect(b.map((x) => x.type)).toEqual(["document", "image", "text", "text", "text"]);
  });
});

describe("AI supplier quotation pre-fill", () => {
  it("maps rows, rejects rows without brand, stores the rest as ai_doc", async () => {
    const rows = rowsFromSupplierQuote(
      {
        supplier: { name: "Công ty Thiên An", country: "VN" },
        documentNo: "BG-123",
        currency: "VND",
        pricesIncludeVat: true,
        incoterm: "DAP",
        validUntil: "2099-12-31",
        quoteDate: null,
        items: [
          { name: "Van bi đồng DN25", nameLanguage: "vi", brand: "Minh Hòa", model: null, spec: "DN25", unit: "cái", unitPrice: "1250000", hsCode: null },
          { name: "Ống PPR 20", nameLanguage: "vi", brand: null, model: null, spec: "PN10", unit: "m", unitPrice: "18000", hsCode: null },
        ],
        notes: [],
      },
      "bg.pdf",
    );
    expect(rows[0].errors).toEqual([]);
    expect(rows[1].errors.join()).toContain("品牌");
    const stats = await commitImport(ctx.db, ctx.seed.users.buyer.id, rows.filter((r) => !r.errors.length), "ai_doc");
    expect(stats.prices).toBe(1);
    const all = await ctx.db.select().from(purchasePrices).where(eq(purchasePrices.sourceType, "ai_doc"));
    expect(all).toHaveLength(1);
    expect(all[0].sourceDoc).toContain("BG-123");
  });
});

describe("AI web price lookup", () => {
  const page = "https://shop.example.vn/siemens-s7-1200-1214c";
  const answer = (offers: object[]) => "Found.\n```json\n" + JSON.stringify({ offers, notes: [] }) + "\n```";
  const offer = {
    supplier: "Shop Example",
    supplierCountry: "VN",
    brand: "Siemens",
    model: "6ES7214-1AG40",
    productTitle: "CPU 1214C",
    price: "8500000",
    currency: "VND",
    priceIncludesVat: true,
    terms: "giao 3 ngày",
    url: page,
    pageTitle: "PLC S7-1200",
  };

  it("keeps only traceable offers with brand, supplier, price and a retrieved URL", () => {
    const res = checkOffers(
      [offer, { ...offer, url: "https://other.example/x" }, { ...offer, brand: "Mitsubishi" }, { ...offer, supplier: null }],
      "Siemens",
      [page + "/"],
    );
    expect(res.map((r) => r.ok)).toEqual([true, false, false, false]);
    // Another page on a site the search did open is accepted.
    expect(checkOffers([{ ...offer, url: "https://shop.example.vn/other-page" }], "Siemens", [page])[0].ok).toBe(true);
    expect(res[1].problems.join()).toContain("来源链接");
  });

  it("salesperson (option B) can look up and adopt; the price is stored as a 30-day web reference with its source", async () => {
    const sent: string[] = [];
    const backend: WebBackend = async (prompt) => {
      sent.push(prompt);
      return { text: answer([offer]), urls: [page] };
    };
    const pid = ctx.seed.products["SIE-S7-1200"];
    const sales = ctx.actor("sales1");
    const r = await searchWebPrices(ctx.db, sales, pid, backend);
    expect(r.offers[0].ok).toBe(true);
    expect(sent[0]).toContain("Siemens");
    expect(noSecret(sent[0])).toBe(true);
    await saveWebPrice(ctx.db, sales, { productId: pid, offer: r.offers[0], searchedAt: r.searchedAt });
    const [pp] = await ctx.db.select().from(purchasePrices).where(eq(purchasePrices.productId, pid));
    expect(pp.sourceType).toBe("web");
    expect(pp.sourceUrl).toBe(page);
    expect(pp.retrievedAt).not.toBeNull();
    expect(pp.validTo).not.toBeNull();
    const [c] = await ctx.db.select().from(customers).where(eq(customers.code, "C-VN01"));
    const cost = await costProduct(ctx.db, { productId: pid, customerId: c.id, customerType: "domestic", currency: "VND", language: "vi-zh", fx: { VND: "1" } });
    expect(cost.costFromWeb).toBe(true);
    expect(cost.noCost).toBe(false);
    await expect(searchWebPrices(ctx.db, ctx.actor("finance"), pid, backend)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("a hand-edited (forged) offer is rejected", async () => {
    const backend: WebBackend = async () => ({ text: answer([offer]), urls: [page] });
    const pid = ctx.seed.products["SIE-S7-1200"];
    const r = await searchWebPrices(ctx.db, ctx.actor("sales1"), pid, backend);
    const forged = { ...r.offers[0], price: "1" };
    await expect(saveWebPrice(ctx.db, ctx.actor("sales1"), { productId: pid, offer: forged, searchedAt: r.searchedAt })).rejects.toMatchObject({ code: "invalid" });
  });

  it("one-click pre-fill searches all lines in one call, fills traceable prices, explains gaps, and adopts on confirm", async () => {
    const calls: string[] = [];
    const valve = { ...offer, supplier: "Van Việt", brand: "Wafer", model: "DN100", price: "950000", url: "https://van.example.vn/wafer-dn100", productTitle: "Van bướm Wafer DN100" };
    const webBackend: WebBackend = async (prompt) => {
      calls.push(prompt);
      const body = { lines: [{ line: 3, offers: [offer] }, { line: 4, offers: [valve] }, { line: 2, offers: [{ ...offer, brand: "Dell", url: "https://unseen.example/x" }] }], notes: [] };
      return { text: "```json\n" + JSON.stringify(body) + "\n```", urls: [page, valve.url] };
    };
    const { backend } = fakeBackend(extraction, (prompt) => (prompt.includes(`[${ctx.seed.products["SIE-S7-1200"]}]`) ? [{ line: 3, productId: ctx.seed.products["SIE-S7-1200"] }] : []));
    const d = await buildDraft(ctx.db, { text: "x", files: [] }, backend, { web: true, webBackend });
    expect(calls).toHaveLength(1);
    expect(noSecret(calls[0])).toBe(true);
    expect(d.lines[2].web?.chosen).toBe(0);
    expect(d.lines[3].web?.chosen).toBe(0);
    expect(d.lines[1].web?.chosen).toBeNull();
    expect(d.lines[1].web?.reason).toBeTruthy();
    const id = await createQuoteFromDraft(ctx.db, ctx.actor("sales1"), {
      customerId: d.customerId!,
      inquiryText: "x",
      webSearchedAt: d.webSearchedAt,
      lines: d.lines.map((l) => ({ productId: l.productId, item: l.item, qty: l.qty, unit: l.unit, brand: l.brand, model: l.model, spec: l.spec, webOffer: l.web?.chosen != null ? l.web.offers[l.web.chosen] : null })),
    });
    const v = await getQuote(ctx.db, ctx.actor("sales1"), id);
    // Siemens line priced from the web price (8.500.000 incl. VAT 10% → net × 1.15 markup).
    expect(v.lines[2].costFromWeb).toBe(true);
    expect(v.lines[2].unitPrice).toBe("8886364");
    // Unknown valve became a branded product with a traceable web price.
    expect(v.lines[3].productId).not.toBeNull();
    expect(v.lines[3].brandName).toBe("Wafer");
    const [pp] = await ctx.db.select().from(purchasePrices).where(eq(purchasePrices.productId, v.lines[3].productId!));
    expect(pp.sourceUrl).toBe(valve.url);
    void products;
  });

  it("quota error is reported on the draft instead of silently skipping", async () => {
    const webBackend: WebBackend = async () => {
      throw Object.assign(new Error("quota"), { status: 503 });
    };
    const { backend } = fakeBackend(extraction);
    const d = await buildDraft(ctx.db, { text: "x", files: [] }, backend, { web: true, webBackend });
    expect(d.webError).toContain("繁忙");
  });

  it("a supplier document price beats a cheaper web price", async () => {
    const pid = ctx.seed.products["DELL-P2422H"];
    const cheap = { ...offer, brand: "Dell", model: "P2422H", price: "100000", url: "https://x.example/dell" };
    const at = new Date().toISOString();
    await saveWebPrice(ctx.db, ctx.actor("buyer"), { productId: pid, offer: { ...cheap, sig: signOffer(cheap, at) }, searchedAt: at });
    const [c] = await ctx.db.select().from(customers).where(eq(customers.code, "C-VN01"));
    const cost = await costProduct(ctx.db, { productId: pid, customerId: c.id, customerType: "domestic", currency: "VND", language: "vi-zh", fx: { VND: "1", CNY: "3550" } });
    expect(cost.costFromWeb).toBe(false);
    expect(cost.supplierName).toBe("Shenzhen Sample Trading");
    void quotes;
  });
});

describe("AI provider selection", () => {
  it("prefers Anthropic, falls back to Gemini, and can be forced", async () => {
    const { aiProvider } = await import("@/lib/services/ai");
    const keep = { a: process.env.ANTHROPIC_API_KEY, g: process.env.GEMINI_API_KEY, p: process.env.AI_PROVIDER };
    try {
      delete process.env.ANTHROPIC_API_KEY;
      delete process.env.AI_PROVIDER;
      process.env.GEMINI_API_KEY = "x";
      expect(aiProvider()).toBe("gemini");
      process.env.ANTHROPIC_API_KEY = "y";
      expect(aiProvider()).toBe("anthropic");
      process.env.AI_PROVIDER = "gemini";
      expect(aiProvider()).toBe("gemini");
      delete process.env.GEMINI_API_KEY;
      expect(aiProvider()).toBeNull();
    } finally {
      for (const [k, v] of [["ANTHROPIC_API_KEY", keep.a], ["GEMINI_API_KEY", keep.g], ["AI_PROVIDER", keep.p]] as const) {
        if (v == null) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});

describe("VipoMall source", () => {
  it("answers lines first; only the rest go to AI web search; stored as vipomall", async () => {
    const { setVipomallSearch } = await import("@/lib/services/vipomall");
    const { searchWebPricesBatch } = await import("@/lib/services/webPrice");
    const keep = { g: process.env.GEMINI_API_KEY, a: process.env.ANTHROPIC_API_KEY };
    delete process.env.GEMINI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    setVipomallSearch(async (q) =>
      q.brand === "Siemens"
        ? [{ supplier: "Shop 1688 A", supplierCountry: "CN", brand: "Siemens", model: "1214C", productTitle: "S7-1200", price: "1500", currency: "CNY", priceIncludesVat: false, terms: null, url: "https://vipomall.vn/product/1", pageTitle: "VipoMall S7-1200" }]
        : [],
    );
    try {
      // No explicit backend → real chain; the AI part has no key here, so only VipoMall can answer.
      const r = await searchWebPricesBatch([
        { line: 1, query: "Siemens S7-1200", brand: "Siemens" },
        { line: 2, query: "Dell P2422H", brand: "Dell" },
      ]);
      const l1 = r.lines.get(1)!;
      expect(l1.offers[0].ok).toBe(true);
      expect(l1.offers[0].source).toBe("vipomall");
      expect(r.lines.get(2)?.offers).toEqual([]);
      expect(r.lines.get(2)?.reason).toContain("VipoMall 没找到");
      expect(r.lines.get(2)?.reason).toContain("未配置 AI 密钥");
      const pid = ctx.seed.products["SIE-S7-1200"];
      await saveWebPrice(ctx.db, ctx.actor("sales1"), { productId: pid, offer: l1.offers[0], searchedAt: r.searchedAt });
      const [pp] = await ctx.db.select().from(purchasePrices).where(eq(purchasePrices.productId, pid));
      expect(pp.sourceType).toBe("vipomall");
      expect(pp.sourceDoc).toContain("VipoMall");
    } finally {
      setVipomallSearch(null);
      if (keep.g != null) process.env.GEMINI_API_KEY = keep.g;
      if (keep.a != null) process.env.ANTHROPIC_API_KEY = keep.a;
    }
  });
});

describe("VipoMall browse parsing", () => {
  it("reads seller, shop and variant prices, and picks the variant matching the model", async () => {
    const { parseDetailText, pickVariant, keywordFor } = await import("@/lib/services/vipomallBrowse");
    const text = ["Sản phẩm gốc trên:", "Tại đây", "Nhà bán:  Sino", "Siemens S7-1200 G2", "4.075 đ - 7.908.782 đ", "9 Mẫu",
      "6ES7212-1AG50-0XB0.", "(10 SP có sẵn)", "4.826.399 đ", "-", "+", "6ES7214-1AH50-0XB0.", "(10 SP có sẵn)", "7.705.995 đ",
      "Cửa hàng thiết bị điều khiển công nghiệpXem shop"].join("\n");
    const d = parseDetailText(text, "Siemens S7-1200 G2");
    expect(d.seller).toBe("Sino");
    expect(d.shop).toBe("Cửa hàng thiết bị điều khiển công nghiệp");
    expect(d.variants).toEqual([{ name: "6ES7212-1AG50-0XB0", price: "4826399" }, { name: "6ES7214-1AH50-0XB0", price: "7705995" }]);
    expect(pickVariant(d.variants, "6ES7214 1AH50")?.price).toBe("7705995");
    expect(pickVariant(d.variants, "6ES7215")).toBeNull();
    expect(pickVariant([{ name: "Màn hình P2422H đã qua sử dụng", price: "1" }, { name: "P2422H mới", price: "2" }], "P2422H")?.price).toBe("2");
    const { modelOf } = await import("@/lib/services/vipomall");
    expect(modelOf("Brand: Siemens\nProduct: PLC Siemens 6ES7212-1AG50-0XB0\nUnit: bộ")).toBe("6ES7212-1AG50-0XB0");
    expect(modelOf("Brand: Wafer\nProduct: Van bướm\nSpecification: DN100")).toBeNull();
    expect(keywordFor({ line: 1, brand: "Siemens", query: "Brand: Siemens\nModel / part number: 6ES7214-1AG40\nName (ZH): PLC" })).toBe("Siemens 6ES7214-1AG40");
  });
});

describe("AI failures are reported, not skipped", () => {
  it("extraction and matching failures become notices; lines without a web price say why", async () => {
    const { describeAiError } = await import("@/lib/services/ai");
    expect(describeAiError({ status: 429 })).toContain("额度");
    expect(describeAiError({ status: 401 })).toContain("密钥");
    expect(describeAiError({ name: "TimeoutError" })).toContain("超时");
    const failing: AiBackend = {
      async extract() {
        throw Object.assign(new Error("busy"), { status: 503 });
      },
      async pick() {
        throw Object.assign(new Error("slow"), { name: "TimeoutError" });
      },
    };
    const webBackend: WebBackend = async () => {
      throw Object.assign(new Error("quota"), { status: 429 });
    };
    const d = await buildDraft(ctx.db, { text: "PLC Siemens 6ES7214-1AG40 2 cái\nvan bướm 3 cái", files: [] }, failing, { web: true, webBackend });
    expect(d.source).toBe("local");
    expect(d.notices.join()).toContain("AI 识别失败");
    expect(d.notices.join()).toContain("繁忙");
    expect(d.webError).toContain("额度");
    // Local lines carry no brand, so each one says why it got no price.
    for (const l of d.lines) expect(l.web?.reason).toBeTruthy();
  });
});

describe("model numbers guard product matching", () => {
  it("does not auto-match 6ES7212 to the catalogue's 6ES7214", async () => {
    const { modelsConflict } = await import("@/lib/services/autofill");
    expect(modelsConflict("6ES7212-1AG50-0XB0", "6ES7214-1AG40")).toBe(true);
    expect(modelsConflict("6ES7214-1AG40-0XB0", "6ES7214-1AG40")).toBe(false);
    expect(modelsConflict(null, "6ES7214-1AG40")).toBe(false);
    const ex: Extraction = { ...extraction, lines: [{ item: "PLC Siemens S7-1200", brand: "Siemens", model: "6ES7212-1AG50-0XB0", spec: null, qty: "2", unit: "bộ" }] };
    const { backend } = fakeBackend(ex, () => [{ line: 1, productId: ctx.seed.products["SIE-S7-1200"] }]);
    const d = await buildDraft(ctx.db, { text: "x", files: [] }, backend);
    expect(d.lines[0].productId).toBeNull();
  });
});

describe("PRD V1.4 AI pieces", () => {
  it("remembers a confirmed customer wording as an alias", async () => {
    const { rememberAlias } = await import("@/lib/services/autofill");
    const pid = ctx.seed.products["DELL-P2422H"];
    await rememberAlias(ctx.db, pid, "màn Dell 24 in văn phòng");
    await rememberAlias(ctx.db, pid, "màn Dell 24 in văn phòng");
    const [p] = await ctx.db.select().from(products).where(eq(products.id, pid));
    expect(p.aliases.split("|").filter((a) => a === "màn Dell 24 in văn phòng")).toHaveLength(1);
  });

  it("AI import cost standards are saved as drafts with sources and ignored until verified", async () => {
    const { lookupImportCosts, verifyImportProfile } = await import("@/lib/services/importCostAi");
    const { findImportProfile } = await import("@/lib/services/costing");
    const { importCostProfiles } = await import("@/db/schema");
    const backend: WebBackend = async () => ({
      text: "```json\n" + JSON.stringify({ hsCode: "8471.50", dutyPct: "0", importVatPct: "10", freightPct: "2", insurancePct: null, clearancePct: "1", localDeliveryPct: null, sources: [{ url: "https://www.customs.gov.vn/tariff", title: "Biểu thuế", covers: "duty, VAT" }], notes: ["Form E 0%"] }) + "\n```",
      urls: ["https://www.customs.gov.vn/tariff"],
    });
    const mgr = ctx.actor("manager");
    const id = await lookupImportCosts(ctx.db, mgr, { categoryId: ctx.seed.categories.IPC, originCountry: "TW" }, backend);
    const [draft] = await ctx.db.select().from(importCostProfiles).where(eq(importCostProfiles.id, id));
    expect(draft.status).toBe("draft");
    expect(draft.sourceUrl).toContain("customs.gov.vn");
    // Draft for IPC/TW is not used: the default profile still applies (freight 5%).
    expect((await findImportProfile(ctx.db, ctx.seed.categories.IPC, "TW"))?.freightPct).toBe("5.000");
    await expect(lookupImportCosts(ctx.db, ctx.actor("sales1"), { categoryId: null, originCountry: "CN" }, backend)).rejects.toMatchObject({ code: "forbidden" });
    await verifyImportProfile(ctx.db, mgr, id);
    expect((await findImportProfile(ctx.db, ctx.seed.categories.IPC, "TW"))?.freightPct).toBe("2.000");
  });
});

describe("fast draft, prices afterwards", () => {
  it("VipoMall-only and AI-only lookups per line; adopted offer keeps its own lookup time", async () => {
    const { lookupLinePrices, createQuoteFromDraft } = await import("@/lib/services/autofill");
    const { setVipomallSearch } = await import("@/lib/services/vipomall");
    const keep = { g: process.env.GEMINI_API_KEY, a: process.env.ANTHROPIC_API_KEY };
    delete process.env.GEMINI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    setVipomallSearch(async () => [{ supplier: "Sino", supplierCountry: "CN", brand: "Siemens", model: "6ES7214-1AG40", productTitle: "S7-1200", price: "5000000", currency: "VND", priceIncludesVat: null, terms: null, url: "https://vipomall.vn/san-pham/x", pageTitle: "S7-1200" }]);
    try {
      const pid = ctx.seed.products["SIE-S7-1200"];
      const v = await lookupLinePrices(ctx.db, [{ line: 1, productId: pid, item: "PLC", brand: "Siemens", model: null, spec: null, unit: "cái" }], { skipAi: true });
      const w = v.lines.get(1)!;
      expect(w.chosen).toBe(0);
      expect(w.searchedAt).toBe(v.searchedAt);
      const none = await lookupLinePrices(ctx.db, [{ line: 2, productId: null, item: "van", brand: "Wafer", model: null, spec: null, unit: "cái" }], { skipVipomall: true });
      expect(none.lines.get(2)?.reason).toContain("未配置 AI 密钥");
      const [c] = await ctx.db.select().from(customers).where(eq(customers.code, "C-VN01"));
      const id = await createQuoteFromDraft(ctx.db, ctx.actor("sales1"), {
        customerId: c.id,
        inquiryText: "x",
        webSearchedAt: "1999-01-01T00:00:00.000Z", // a different draft-level time must not break the signature
        lines: [{ productId: pid, item: "PLC", qty: "1", unit: "cái", webOffer: w.offers[0], webSearchedAt: w.searchedAt }],
      });
      const q = await getQuote(ctx.db, ctx.actor("manager"), id);
      const ln = q.lines[0] as { costSourceType?: string | null; costTaxKnown?: boolean };
      expect(ln.costSourceType).toBe("vipomall");
      expect(ln.costTaxKnown).toBe(false);
    } finally {
      setVipomallSearch(null);
      if (keep.g != null) process.env.GEMINI_API_KEY = keep.g;
      if (keep.a != null) process.env.ANTHROPIC_API_KEY = keep.a;
    }
  });
});
