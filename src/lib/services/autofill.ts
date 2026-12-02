/**
 * AI auto-fill of a quote draft: extract the inquiry, match the customer locally, match products locally first
 * and let the model choose only among catalogue candidates when the local match is unsure.
 * With web lookup on (one click), every line is then searched on the web in one batched call: each usable offer
 * has brand, supplier, price and a source page the search opened. Nothing is stored until the quoter confirms;
 * a line with no traceable offer keeps no price and shows why. Our own prices are never sent to the model.
 */
import type { DB } from "@/db";
import { customers } from "@/db/schema";
import { aiExtract, aiPick, defaultBackend, type AiBackend, type Extraction, type PickRequest } from "./ai";
import { matchLine, norm, parseInquiry, productIndex, stripDiacritics } from "./inquiry";
import type { InquiryFile } from "./inquiryFiles";
import { brands, products, quotes } from "@/db/schema";
import { eq } from "drizzle-orm";
import { productQuery, saveWebPrice, searchWebPricesBatch, type CheckedOffer, type Offer, type WebBackend } from "./webPrice";
import { ensureBrand } from "./master";
import { modelOf } from "./vipomall";

const compactModel = (s: string) => norm(s).replace(/\s+/g, "");
/** Two model numbers conflict when both are known and neither contains the other (6ES7212 vs 6ES7214). */
export function modelsConflict(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return false;
  const x = compactModel(a);
  const y = compactModel(b);
  return !!x && !!y && !x.includes(y) && !y.includes(x);
}
import { autoSku } from "./priceImport";
import { costProduct } from "./costing";
import { createQuote, saveLines, type Actor, type LineInput } from "./quotes";

export const AUTO_MATCH = 0.6;

export type DraftLine = {
  item: string;
  brand: string | null;
  model: string | null;
  spec: string | null;
  qty: string;
  unit: string;
  productId: number | null;
  matchedBy: "local" | "ai" | null;
  candidates: { productId: number; label: string; score: number }[];
  /** Web lookup for this line: offers (checked) and, when none is usable, the reason. */
  web?: { offers: CheckedOffer[]; reason: string | null; chosen: number | null; searchedAt?: string };
};

export type Draft = {
  source: "ai" | "local";
  customerId: number | null;
  customerHint: string | null;
  customerCandidates: { id: number; label: string; score: number }[];
  lines: DraftLine[];
  deliveryTime: string;
  requiredDate: string | null;
  deliveryPlace: string;
  incoterm: string;
  paymentTerms: string;
  missing: string[];
  /** Set when the web lookup as a whole did not run (quota, busy, no key). */
  webError: string | null;
  webSearchedAt: string | null;
  /** What did not work in this pre-fill and why, in plain words. */
  notices: string[];
};

function nameScore(a: string, b: string) {
  const x = new Set(norm(a).split(" ").filter((t) => t.length > 1 && !["cong", "ty", "tnhh", "co", "ltd", "jsc", "company", "limited", "cp", "mtv"].includes(t)));
  const y = new Set(norm(b).split(" "));
  if (!x.size) return 0;
  let hit = 0;
  for (const t of x) if (y.has(t)) hit++;
  return hit / x.size;
}

export async function matchCustomer(db: DB, ex: Extraction["customer"] | null) {
  if (!ex || (!ex.company && !ex.taxCode)) return [];
  const rows = await db.select({ id: customers.id, code: customers.code, name: customers.name, taxCode: customers.taxCode }).from(customers);
  return rows
    .map((c) => ({
      id: c.id,
      label: `${c.code} · ${c.name}`,
      score: ex.taxCode && c.taxCode && ex.taxCode.replace(/\D/g, "") === c.taxCode.replace(/\D/g, "") ? 1 : ex.company ? nameScore(ex.company, c.name) : 0,
    }))
    .filter((c) => c.score >= 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

export async function buildDraft(
  db: DB,
  input: { text: string; files: InquiryFile[] },
  given?: AiBackend,
  opts: { web?: boolean; webBackend?: WebBackend } = {},
): Promise<Draft> {
  const backend = given ?? (await defaultBackend()) ?? undefined;
  const notices: string[] = [];
  const ex = backend ? await aiExtract(input.text, input.files, backend, notices) : null;
  if (!backend) notices.push("未配置 AI 密钥：只按本地规则拆行，没有 AI 识别和联网查价 / Chưa cấu hình AI");
  const index = await productIndex(db);
  const brandOf = new Map(index.map((p) => [p.productId, norm(p.brand)]));
  const modelById = new Map(index.map((p) => [p.productId, p.model]));

  const raw: Omit<DraftLine, "productId" | "matchedBy" | "candidates">[] = ex
    ? ex.lines.map((l) => ({ item: l.item, brand: l.brand, model: l.model, spec: l.spec, qty: l.qty ?? "1", unit: l.unit ?? "" }))
    : parseInquiry(input.text)
        // Local parser: a line with no quantity and no catalogue match is a greeting or a sentence, not an item.
        .filter((l) => l.qty != null || matchLine(l.text, index).length > 0)
        .map((l) => ({ item: l.text, brand: null, model: null, spec: null, qty: l.qty ?? "1", unit: l.unit ?? "" }));

  const lines: DraftLine[] = raw.map((l) => {
    const query = [l.brand, l.item, l.model, l.spec].filter(Boolean).join(" ");
    let cands = matchLine(query, index, 8, 0.2);
    // A brand the customer named must match the product's brand.
    if (l.brand) {
      const b = norm(stripDiacritics(l.brand));
      const same = cands.filter((c) => brandOf.get(c.productId) === b);
      if (same.length) cands = same;
    }
    // Never auto-match a product whose model number differs from the one the customer asked for.
    const lineModel = l.model || modelOf(`${l.item} ${l.spec ?? ""}`);
    const modelOk = (pid: number) => !modelsConflict(lineModel, modelById.get(pid));
    const best = cands.find((c) => modelOk(c.productId));
    const auto = best && best.score >= AUTO_MATCH ? best.productId : null;
    return {
      ...l,
      productId: auto,
      matchedBy: auto ? "local" : null,
      candidates: cands.map((c) => ({ productId: c.productId, label: `${c.sku} · ${c.label}`, score: c.score })),
    };
  });

  // Unsure lines: let the model choose among catalogue labels (no prices in the request).
  if (ex) {
    const reqs: PickRequest[] = lines
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => !l.productId && l.candidates.length)
      .map(({ l, i }) => ({
        line: i + 1,
        text: [l.brand, l.item, l.model, l.spec].filter(Boolean).join(" "),
        candidates: l.candidates.map((c) => ({ productId: c.productId, label: c.label })),
      }));
    const picks = await aiPick(reqs, backend, notices);
    for (const [line, pid] of picks) {
      const ln = lines[line - 1];
      if (pid && modelsConflict(ln.model || modelOf(`${ln.item} ${ln.spec ?? ""}`), modelById.get(pid))) continue;
      if (pid) {
        lines[line - 1].productId = pid;
        lines[line - 1].matchedBy = "ai";
      }
    }
  }

  let webError: string | null = null;
  let webSearchedAt: string | null = null;
  if (opts.web && lines.length) {
    const res = await lookupLinePrices(db, lines.map((l, i) => ({ line: i + 1, ...l })), { webBackend: opts.webBackend });
    webError = res.error;
    webSearchedAt = res.searchedAt;
    for (const [line, w] of res.lines) lines[line - 1].web = w;
  }


  const customerCandidates = await matchCustomer(db, ex?.customer ?? null);
  return {
    source: ex ? "ai" : "local",
    customerId: customerCandidates[0]?.score === 1 || (customerCandidates.length === 1 && customerCandidates[0].score >= 0.7) ? customerCandidates[0].id : null,
    customerHint: ex?.customer.company ?? null,
    customerCandidates,
    lines,
    deliveryTime: ex?.deliveryTime ?? "",
    requiredDate: ex?.requiredDate && /^\d{4}-\d{2}-\d{2}$/.test(ex.requiredDate) ? ex.requiredDate : null,
    deliveryPlace: ex?.deliveryPlace ?? "",
    incoterm: (ex?.incoterm ?? "").toUpperCase(),
    paymentTerms: ex?.paymentTerms ?? "",
    missing: ex?.missing ?? [],
    webError,
    webSearchedAt,
    notices,
  };
}

export type DraftConfirm = {
  customerId: number;
  inquiryText: string;
  lines: { productId: number | null; item: string; qty: string; unit: string; brand?: string | null; model?: string | null; spec?: string | null; webOffer?: (Offer & { sig?: string }) | null; webSearchedAt?: string | null }[];
  webSearchedAt?: string | null;
  deliveryTime?: string;
  requiredDate?: string | null;
  deliveryPlace?: string;
  incoterm?: string;
  paymentTerms?: string;
  missing?: string[];
};

/** Create the quote from a reviewed draft. Prices come from the price database here, never from the model. */
export async function createQuoteFromDraft(db: DB, actor: Actor, d: DraftConfirm) {
  const q = await createQuote(db, actor, { customerId: d.customerId, inquiryText: d.inquiryText });
  // The quoter confirmed these matches: remember the customer's wording as an alias (any language).
  for (const l of d.lines) if (l.productId && l.item.trim()) await rememberAlias(db, l.productId, l.item);
  const lines: LineInput[] = [];
  for (const l of d.lines) {
    if (!l.item.trim() && !l.productId) continue;
    // Adopted web price: an unknown product is created with the offer's brand, then the price is stored with its source.
    if (l.webOffer) {
      if (!l.productId) l.productId = await productFromOffer(db, l, l.webOffer);
      await saveWebPrice(db, actor, { productId: l.productId, offer: l.webOffer, searchedAt: l.webSearchedAt ?? d.webSearchedAt ?? new Date().toISOString() });
    }
    if (l.productId) {
      const c = await costProduct(db, {
        productId: l.productId,
        customerId: q.customerId,
        customerType: q.customerType,
        currency: q.currency,
        language: q.language,
        fx: q.fxSnapshot.rates,
        qty: l.qty || "1",
      });
      lines.push({ productId: l.productId, description: c.description, spec: c.spec, unit: c.unit || l.unit, qty: l.qty || "1", unitPrice: c.suggestedPrice, vatRate: c.vatRate });
    } else {
      lines.push({ productId: null, description: l.item.trim(), spec: [l.model, l.spec].filter(Boolean).join(" · "), unit: l.unit, qty: l.qty || "1", unitPrice: null });
    }
  }
  const exportish = q.customerType !== "domestic";
  // Open questions and the delivery place stay internal: they are for the quoter, not the customer's copy.
  const internalNotes = [d.deliveryPlace ? `交货地 / Nơi giao: ${d.deliveryPlace}` : "", ...(d.missing?.length ? [`待确认 / Cần hỏi: ${d.missing.join("；")}`] : [])]
    .filter(Boolean)
    .join("\n");
  if (internalNotes) await db.update(quotes).set({ internalNotes }).where(eq(quotes.id, q.id));
  await saveLines(db, actor, q.id, lines, {
    deliveryTime: d.deliveryTime ?? "",
    requiredDate: d.requiredDate || null,
    ...(d.paymentTerms ? { paymentTerms: d.paymentTerms } : {}),
    ...(exportish && d.incoterm ? { incoterm: d.incoterm } : {}),
    ...(exportish && d.deliveryPlace ? { incotermPlace: d.deliveryPlace } : {}),
  });
  return q.id;
}

async function productFromOffer(db: DB, l: DraftConfirm["lines"][number], o: Offer) {
  const brandName = (o.brand || l.brand || "").trim();
  const brandId = await ensureBrand(db, brandName);
  const model = (o.model || l.model || "").trim();
  let sku = autoSku({ brand: brandName, model, nameVi: l.item, spec: l.spec ?? undefined });
  for (let n = 2; (await db.select({ id: products.id }).from(products).where(eq(products.sku, sku))).length; n++) sku = `${sku.replace(/-\d+$/, "")}-${n}`;
  const [p] = await db
    .insert(products)
    .values({ sku, brandId, model, nameZh: l.item, nameVi: l.item, nameEn: o.productTitle ?? "", spec: l.spec ?? "", unit: l.unit || "cái" })
    .returning({ id: products.id });
  return p.id;
}

/** Add the customer's wording to the product's aliases unless it is already a known name or alias. */
export async function rememberAlias(db: DB, productId: number, text: string) {
  const alias = text.replace(/\|/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  if (alias.length < 3) return;
  const [p] = await db.select().from(products).where(eq(products.id, productId));
  if (!p) return;
  const known = [p.nameZh, p.nameVi, p.nameEn, p.sku, p.model, ...p.aliases.split("|")].map((x) => norm(x)).filter(Boolean);
  if (known.includes(norm(alias))) return;
  const aliases = [...p.aliases.split("|").filter(Boolean), alias].slice(-30).join("|");
  await db.update(products).set({ aliases }).where(eq(products.id, productId));
}

export type LookupLine = Pick<DraftLine, "productId" | "item" | "brand" | "model" | "spec" | "unit"> & { line: number };

/**
 * Price lookup for draft lines (VipoMall first, then AI web search). Runs after the draft is shown, so the draft
 * itself stays within the 15-second target; the page calls it line by line for VipoMall and once for the rest.
 */
export async function lookupLinePrices(
  db: DB,
  items: LookupLine[],
  opts: { webBackend?: WebBackend; skipVipomall?: boolean; skipAi?: boolean } = {},
) {
  const batch = [];
  for (const l of items) {
    if (l.productId) {
      const [row] = await db
        .select({ p: products, brand: brands.name })
        .from(products)
        .innerJoin(brands, eq(brands.id, products.brandId))
        .where(eq(products.id, l.productId));
      if (row) {
        batch.push({ line: l.line, query: productQuery({ ...row.p, brand: row.brand }), brand: row.brand });
        continue;
      }
    }
    const q = [l.brand && `Brand: ${l.brand}`, `Product: ${l.item}`, l.model && `Model: ${l.model}`, l.spec && `Specification: ${l.spec}`, l.unit && `Unit: ${l.unit}`];
    batch.push({ line: l.line, query: q.filter(Boolean).join("\n"), brand: l.brand });
  }
  const res = await searchWebPricesBatch(batch, opts.webBackend, undefined, { skipVipomall: opts.skipVipomall, skipAi: opts.skipAi });
  const lines = new Map<number, NonNullable<DraftLine["web"]>>();
  for (const [line, r] of res.lines) {
    const okIdx = r.offers.map((o, k) => (o.ok ? k : -1)).filter((k) => k >= 0);
    lines.set(line, { offers: r.offers, reason: r.reason, chosen: okIdx[0] ?? null, searchedAt: res.searchedAt });
  }
  return { lines, error: res.error, searchedAt: res.searchedAt };
}
