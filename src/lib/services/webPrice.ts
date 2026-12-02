/**
 * AI web price lookup ("AI 网络参考价"). On a button press the model searches the web for the product and returns
 * offers; each offer must name the brand and the supplier and cite a page the search actually retrieved.
 * Salespeople may use it from their quotes (they then see the web price and its source; agreed 2026-12-01).
 * The request contains only the product description (brand, model, names, spec, unit) — never our purchase
 * prices, costs, selling prices or customer data. Nothing is stored until a person confirms an offer.
 */
import { eq } from "drizzle-orm";
import { createHmac, timingSafeEqual } from "node:crypto";
import Decimal from "decimal.js";
import { z } from "zod";
import type { DB } from "@/db";
import { auditLog, brands, costTasks, products, purchasePrices } from "@/db/schema";
import { AppError, forbidden, notFound } from "@/lib/errors";
import { canEditPurchasePrices, canQuote, type Role } from "@/lib/perm";

/** Decided by the person (2026-12-01, option B): salespeople may run and confirm web lookups on their quotes. */
export const canWebPrice = (r: Role) => canEditPurchasePrices(r) || canQuote(r);
import { aiProvider, describeAiError, MODEL } from "./ai";
import { norm } from "./inquiry";
import { ensureSupplier } from "./master";
import { searchVipomall, vipomallEnabled } from "./vipomall";
import type { Actor } from "./quotes";

export const WEB_PRICE_VALID_DAYS = 30;

export const Offer = z.object({
  supplier: z.string().nullable(),
  supplierCountry: z.string().nullable(),
  brand: z.string().nullable(),
  model: z.string().nullable(),
  productTitle: z.string().nullable(),
  price: z.string().nullable(),
  currency: z.string().nullable(),
  priceIncludesVat: z.boolean().nullable(),
  terms: z.string().nullable(),
  url: z.string().nullable(),
  pageTitle: z.string().nullable(),
  /** Where the offer came from: AI web search (default) or the VipoMall partner API. */
  source: z.enum(["web", "vipomall"]).optional(),
});
const Result = z.object({ offers: z.array(Offer), notes: z.array(z.string()).default([]) });
export type Offer = z.infer<typeof Offer>;

export type CheckedOffer = Offer & { ok: boolean; problems: string[]; price: string | null; currency: string | null; sig?: string };

// Offers travel through the browser between search and confirm; a server signature makes sure the
// confirmed offer is exactly what the search returned (no hand-made prices or links).
const offerKey = () => process.env.SESSION_SECRET || "dev-only-insecure-secret-change-me";
const offerPayload = (o: Offer, searchedAt: string) =>
  JSON.stringify([o.supplier, o.supplierCountry, o.brand, o.model, o.productTitle, o.price, o.currency, o.priceIncludesVat, o.terms, o.url, o.pageTitle, o.source ?? "web", searchedAt]);
export function signOffer(o: Offer, searchedAt: string) {
  return createHmac("sha256", offerKey()).update(offerPayload(o, searchedAt)).digest("hex");
}
export function verifyOffer(o: Offer & { sig?: string }, searchedAt: string) {
  if (!o.sig) return false;
  const a = Buffer.from(o.sig, "hex");
  const b = Buffer.from(signOffer(o, searchedAt), "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
const signAll = (offers: CheckedOffer[], searchedAt: string) => offers.map((o) => (o.ok ? { ...o, sig: signOffer(o, searchedAt) } : o));
export type WebPriceResult = { productLabel: string; offers: CheckedOffer[]; notes: string[]; searchedAt: string };

/** Pluggable for tests. Returns the model's final text and every URL the search/fetch tools retrieved. */
export type WebBackend = (prompt: string) => Promise<{ text: string; urls: string[] }>;

export const SYSTEM = `You research current market prices for industrial products sold in Vietnam for a trading company's purchasing team.
Search the web (supplier sites, distributors, marketplaces in Vietnam and China, manufacturer price lists) for the exact product described.
Rules:
- Only report offers where the page itself shows a price for this exact brand and model/specification. Never estimate or average prices.
- Every offer must name the brand, the selling supplier/shop, and the URL of the page that shows the price.
- Report the price exactly as shown, as a plain number with '.' as the decimal point and no thousands separators.
- Up to 6 offers, cheapest credible first. If nothing reliable is found, return an empty list and say why in notes (Chinese).
End your answer with one JSON code block exactly in this shape:
\`\`\`json
{"offers":[{"supplier":"","supplierCountry":"VN","brand":"","model":"","productTitle":"","price":"","currency":"VND","priceIncludesVat":null,"terms":"","url":"","pageTitle":""}],"notes":[""]}
\`\`\``;

export function productQuery(p: { brand: string; model: string; nameZh: string; nameVi: string; nameEn: string; spec: string; unit: string }) {
  return [
    `Brand: ${p.brand}`,
    p.model && `Model / part number: ${p.model}`,
    p.nameEn && `Name (EN): ${p.nameEn}`,
    p.nameVi && `Name (VI): ${p.nameVi}`,
    p.nameZh && `Name (ZH): ${p.nameZh}`,
    p.spec && `Specification: ${p.spec}`,
    p.unit && `Unit: ${p.unit}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function collectUrls(x: unknown, out: Set<string>) {
  if (Array.isArray(x)) x.forEach((v) => collectUrls(v, out));
  else if (x && typeof x === "object") {
    for (const [k, v] of Object.entries(x)) {
      if (k === "url" && typeof v === "string") out.add(v);
      else collectUrls(v, out);
    }
  }
}

export const claudeWebBackend: WebBackend = (prompt) => claudeWebBackendWith(SYSTEM)(prompt);

const claudeWebBackendWith = (system: string): WebBackend => async (prompt) => {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic({ timeout: 300_000, maxRetries: 1 });
  const messages: { role: "user" | "assistant"; content: unknown }[] = [{ role: "user", content: prompt }];
  const urls = new Set<string>();
  let text = "";
  // A long server-tool turn may pause; send it back so the server continues (bounded).
  for (let i = 0; i < 4; i++) {
    const res = await client.messages.create({
      model: MODEL(),
      max_tokens: 16000,
      system,
      output_config: { effort: "medium" },
      tools: [
        { type: "web_search_20260209", name: "web_search", max_uses: 8 },
        { type: "web_fetch_20260209", name: "web_fetch", max_uses: 6 },
      ],
      messages: messages as never,
    });
    collectUrls(res.content, urls);
    text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    if (res.stop_reason !== "pause_turn") {
      if (res.stop_reason === "refusal") text = "";
      break;
    }
    messages.push({ role: "assistant", content: res.content });
  }
  return { text, urls: [...urls] };
};

export function parseOffers(text: string) {
  const m = text.match(/```json\s*([\s\S]*?)```/i) ?? text.match(/(\{[\s\S]*"offers"[\s\S]*\})\s*$/);
  if (!m) return null;
  try {
    return Result.parse(JSON.parse(m[1]));
  } catch {
    return null;
  }
}

const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};
const normUrl = (u: string) => u.trim().replace(/#.*$/, "").replace(/\/+$/, "").toLowerCase();

/** Keep only offers that are traceable: brand matches, supplier named, price parsed, URL actually retrieved. */
export function checkOffers(offers: Offer[], productBrand: string, retrieved: string[]): CheckedOffer[] {
  const seen = new Set(retrieved.map(normUrl));
  // Search engines often return a different page of the same shop; accept the same site, never an unseen one.
  const hosts = new Set(retrieved.map(host).filter(Boolean));
  const pb = norm(productBrand);
  return offers.map((o) => {
    const problems: string[] = [];
    if (!o.brand || !norm(o.brand).includes(pb) && !pb.includes(norm(o.brand))) problems.push("品牌不符或缺失");
    if (!o.supplier?.trim()) problems.push("缺少供应商");
    let price: string | null = null;
    try {
      const d = new Decimal(String(o.price ?? "").replace(/[^\d.]/g, ""));
      if (d.gt(0)) price = d.toString();
    } catch {
      /* invalid */
    }
    if (!price) problems.push("没有明确价格");
    const cur = (o.currency ?? "").toUpperCase().replace("RMB", "CNY").replace("VNĐ", "VND");
    if (!["VND", "USD", "CNY"].includes(cur)) problems.push(`币种不支持：${o.currency ?? "未知"}`);
    if (!o.url || !/^https?:\/\//i.test(o.url)) problems.push("缺少来源链接");
    else if (!seen.has(normUrl(o.url)) && !hosts.has(host(o.url))) problems.push("来源链接不是本次搜索实际打开的网站");
    return { ...o, price, currency: ["VND", "USD", "CNY"].includes(cur) ? cur : null, ok: problems.length === 0, problems };
  });
}

async function loadProduct(db: DB, productId: number) {
  const [row] = await db
    .select({ p: products, brand: brands.name })
    .from(products)
    .innerJoin(brands, eq(brands.id, products.brandId))
    .where(eq(products.id, productId));
  if (!row) throw notFound();
  return row;
}

export async function defaultWebBackend(system = SYSTEM): Promise<WebBackend | null> {
  const p = aiProvider();
  if (p === "anthropic") return claudeWebBackendWith(system);
  if (p === "gemini") return (await import("./gemini")).geminiWebBackend(system);
  return null;
}

export async function searchWebPrices(db: DB, actor: Actor, productId: number, given?: WebBackend): Promise<WebPriceResult> {
  if (!canWebPrice(actor.role)) throw forbidden();
  const backend = given ?? (await defaultWebBackend());
  if (!backend) throw new AppError("invalid", "未配置 AI 密钥 / Chưa cấu hình AI");
  const { p, brand } = await loadProduct(db, productId);
  const query = productQuery({ ...p, brand });
  let out: { text: string; urls: string[] };
  try {
    out = await backend(`Find current prices for this product:\n${query}`);
  } catch (e) {
    const why = describeAiError(e);
    console.error("[price lookup] single web search failed:", why, e);
    throw new AppError("ai_failed", `网络查价失败：${why}`);
  }
  const parsed = parseOffers(out.text);
  if (!parsed) throw new AppError("ai_failed", "AI 没有按要求返回结果（可能被拒绝或格式不对），请稍后再试");
  await db.insert(auditLog).values({ userId: actor.id, action: "web_price_search", entity: "product", entityId: productId, detail: { offers: parsed.offers.length } });
  const searchedAt = new Date().toISOString();
  return {
    productLabel: `${p.sku} · ${brand} · ${p.nameZh}`,
    offers: signAll(checkOffers(parsed.offers, brand, out.urls), searchedAt),
    notes: parsed.notes,
    searchedAt,
  };
}

/** The buyer confirmed one offer: store it as a web reference purchase price with its source. */
export async function saveWebPrice(
  db: DB,
  actor: Actor,
  input: { productId: number; offer: Offer & { sig?: string }; searchedAt: string },
) {
  if (!canWebPrice(actor.role)) throw forbidden();
  if (!verifyOffer(input.offer, input.searchedAt)) throw new AppError("invalid", "网络价格与查询结果不一致，请重新查价 / Dữ liệu giá không khớp");
  const { brand } = await loadProduct(db, input.productId);
  // Re-check on the server; the URL check was done at search time, so only shape checks here.
  const [checked] = checkOffers([input.offer], brand, [input.offer.url ?? ""]);
  if (!checked.ok) throw new AppError("invalid", `该报价不可用：${checked.problems.join("；")}`);
  // VipoMall shops are bought through VipoMall: keep them apart from direct suppliers of the same name.
  const supplierName = checked.source === "vipomall" ? `${checked.supplier} (VipoMall)` : checked.supplier!;
  const supplierId = await ensureSupplier(db, supplierName, checked.supplierCountry || "VN");
  const today = new Date().toISOString().slice(0, 10);
  const to = new Date(Date.now() + WEB_PRICE_VALID_DAYS * 86400_000).toISOString().slice(0, 10);
  const [row] = await db
    .insert(purchasePrices)
    .values({
      productId: input.productId,
      supplierId,
      price: checked.price!,
      currency: checked.currency as "VND" | "USD" | "CNY",
      taxIncluded: checked.priceIncludesVat ?? false,
      taxKnown: checked.priceIncludesVat != null,
      incoterm: (checked.supplierCountry || "VN").toUpperCase() === "VN" ? "DAP" : "EXW",
      validFrom: today,
      validTo: to,
      sourceType: checked.source === "vipomall" ? "vipomall" : "web",
      sourceUrl: checked.url!,
      retrievedAt: new Date(input.searchedAt),
      sourceDoc: `${checked.source === "vipomall" ? "VipoMall" : "AI 网络参考价"} · ${checked.pageTitle || checked.productTitle || ""}`.trim(),
      note: checked.terms ?? "",
      createdBy: actor.id,
    })
    .returning({ id: purchasePrices.id });
  await db.update(costTasks).set({ status: "done" }).where(eq(costTasks.productId, input.productId));
  await db.insert(auditLog).values({ userId: actor.id, action: "web_price_confirm", entity: "purchase_price", entityId: row.id, detail: { url: checked.url } });
  return row.id;
}

// ---------------------------------------------------------------------------------------------
// Batch lookup for the one-click "AI 预填": every inquiry line in ONE grounded call (the free
// Gemini tier allows very few search calls, so one call per line would hit the quota at once).
// ---------------------------------------------------------------------------------------------
export type BatchItem = { line: number; query: string; brand: string | null };
export type BatchLineResult = { offers: CheckedOffer[]; reason: string | null };
export type BatchResult = { lines: Map<number, BatchLineResult>; error: string | null; searchedAt: string };

const BatchSchema = z.object({
  lines: z.array(z.object({ line: z.number().int(), offers: z.array(Offer).default([]), note: z.string().nullable().optional() })),
  notes: z.array(z.string()).default([]),
});

export const BATCH_SYSTEM = SYSTEM.replace(
  /End your answer with one JSON code block[\s\S]*$/,
  `Several products are listed, each with a line number. Search for each one.
End your answer with one JSON code block exactly in this shape (up to 3 offers per line):
\`\`\`json
{"lines":[{"line":1,"offers":[{"supplier":"","supplierCountry":"VN","brand":"","model":"","productTitle":"","price":"","currency":"VND","priceIncludesVat":null,"terms":"","url":"","pageTitle":""}],"note":"why nothing was found, in Chinese, or null"}],"notes":[]}
\`\`\``,
);

export function batchPrompt(items: BatchItem[]) {
  return "Find current prices for these products:\n\n" + items.map((i) => `Line ${i.line}:\n${i.query}`).join("\n\n");
}

export function quotaMessage(e: unknown): string {
  return `AI 联网查价失败：${describeAiError(e)}`;
}

export async function searchWebPricesBatch(
  items: BatchItem[],
  given?: WebBackend,
  systemOverride?: string,
  only: { skipVipomall?: boolean; skipAi?: boolean } = {},
): Promise<BatchResult> {
  const searchedAt = new Date().toISOString();
  const lines = new Map<number, BatchLineResult>();
  const searchable = items.filter((i) => {
    if (!i.brand) {
      lines.set(i.line, { offers: [], reason: "询价未注明品牌，无法按品牌查价" });
      return false;
    }
    return true;
  });
  if (!searchable.length) return { lines, error: null, searchedAt };

  // 1) VipoMall partner API first (traceable by construction, no AI quota). Lines it answers skip the web search.
  let vipoError: string | null = null;
  const vipoMiss = new Map<number, string>();
  if (!given && !only.skipVipomall && vipomallEnabled()) {
    const v = await searchVipomall(searchable.map((i) => ({ line: i.line, query: i.query, brand: i.brand! })));
    vipoError = v.error;
    console.info(`[price lookup] VipoMall: ${searchable.length} line(s), ${[...v.results.values()].reduce((n, o) => n + o.length, 0)} offer(s)${v.error ? `, error: ${v.error}` : ""}`);
    for (const it of [...searchable]) {
      const offers = (v.results.get(it.line) ?? []).map((o) => ({ ...o, source: "vipomall" as const }));
      const checked = signAll(checkOffers(offers, it.brand!, offers.map((o) => o.url ?? "")), searchedAt);
      if (checked.some((o) => o.ok)) {
        lines.set(it.line, { offers: checked, reason: null });
        searchable.splice(searchable.indexOf(it), 1);
      } else {
        vipoMiss.set(it.line, v.error ? "VipoMall 查询出错" : offers.length ? "VipoMall 的结果品牌或型号不符" : "VipoMall 没找到与型号一致的商品");
      }
    }
    if (!searchable.length) return { lines, error: vipoError, searchedAt };
  }

  if (only.skipAi) {
    for (const it of searchable) lines.set(it.line, { offers: [], reason: vipoMiss.get(it.line) ?? "VipoMall 未查询" });
    return { lines, error: vipoError, searchedAt };
  }

  // 2) AI web search for the rest.
  const backend = given ?? (await defaultWebBackend(systemOverride ?? BATCH_SYSTEM));
  if (!backend) {
    for (const it of searchable) lines.set(it.line, { offers: [], reason: [vipoMiss.get(it.line), "未配置 AI 密钥，没有联网搜索"].filter(Boolean).join("；") });
    return { lines, error: vipoError, searchedAt };
  }
  let out: { text: string; urls: string[] } | null = null;
  let error: string | null = null;
  for (let attempt = 0; attempt < 2 && !out; attempt++) {
    try {
      out = await backend(batchPrompt(searchable));
    } catch (e) {
      error = quotaMessage(e);
      console.error("[price lookup] AI web search failed:", error);
      const status = (e as { status?: number }).status;
      // Per-minute limits clear quickly: one retry after a short pause.
      if (status === 429 && attempt === 0) await new Promise((r) => setTimeout(r, 20_000));
      else break;
    }
  }
  if (!out) {
    // Say per line why there is no price, instead of leaving the cell empty.
    for (const it of searchable) {
      lines.set(it.line, { offers: [], reason: [vipoMiss.get(it.line), `AI 联网搜索没有执行：${error ?? "未配置 AI 密钥"}`].filter(Boolean).join("；") });
    }
    console.info(`[price lookup] AI web search skipped for ${searchable.length} line(s): ${error}`);
    return { lines, error: [vipoError, error].filter(Boolean).join("；"), searchedAt };
  }
  const m = out.text.match(/```json\s*([\s\S]*?)```/i);
  let parsed: z.infer<typeof BatchSchema> | null = null;
  try {
    parsed = m ? BatchSchema.parse(JSON.parse(m[1])) : null;
  } catch {
    parsed = null;
  }
  if (!parsed) return { lines, error: "AI 没有返回可用的查价结果", searchedAt };
  for (const it of searchable) {
    const got = parsed.lines.find((l) => l.line === it.line);
    const offers = signAll(checkOffers(got?.offers ?? [], it.brand!, out.urls), searchedAt);
    const ok = offers.filter((o) => o.ok);
    lines.set(it.line, {
      offers,
      reason: ok.length
        ? null
        : [vipoMiss.get(it.line), got?.note || (offers.length ? "AI 找到的结果都不满足品牌、供应商、价格和来源要求" : "AI 联网搜索没有找到带价格的可靠来源")].filter(Boolean).join("；"),
    });
  }
  return { lines, error: null, searchedAt };
}
