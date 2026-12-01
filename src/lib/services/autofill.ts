/**
 * AI auto-fill of a quote draft: extract the inquiry, match the customer locally, match products locally first
 * and let the model choose only among catalogue candidates when the local match is unsure.
 * The draft carries no prices; prices are computed by the system when the quote is created.
 */
import type { DB } from "@/db";
import { customers } from "@/db/schema";
import { aiExtract, aiPick, defaultBackend, type AiBackend, type Extraction, type PickRequest } from "./ai";
import { matchLine, norm, parseInquiry, productIndex, stripDiacritics } from "./inquiry";
import type { InquiryFile } from "./inquiryFiles";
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
};

export type Draft = {
  source: "ai" | "local";
  customerId: number | null;
  customerHint: string | null;
  customerCandidates: { id: number; label: string; score: number }[];
  lines: DraftLine[];
  deliveryTime: string;
  deliveryPlace: string;
  incoterm: string;
  paymentTerms: string;
  missing: string[];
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
): Promise<Draft> {
  const backend = given ?? (await defaultBackend()) ?? undefined;
  const ex = backend ? await aiExtract(input.text, input.files, backend) : null;
  const index = await productIndex(db);
  const brandOf = new Map(index.map((p) => [p.productId, norm(p.brand)]));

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
    const best = cands[0];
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
    const picks = await aiPick(reqs, backend);
    for (const [line, pid] of picks) {
      if (pid) {
        lines[line - 1].productId = pid;
        lines[line - 1].matchedBy = "ai";
      }
    }
  }

  const customerCandidates = await matchCustomer(db, ex?.customer ?? null);
  return {
    source: ex ? "ai" : "local",
    customerId: customerCandidates[0]?.score === 1 || (customerCandidates.length === 1 && customerCandidates[0].score >= 0.7) ? customerCandidates[0].id : null,
    customerHint: ex?.customer.company ?? null,
    customerCandidates,
    lines,
    deliveryTime: ex?.deliveryTime ?? "",
    deliveryPlace: ex?.deliveryPlace ?? "",
    incoterm: (ex?.incoterm ?? "").toUpperCase(),
    paymentTerms: ex?.paymentTerms ?? "",
    missing: ex?.missing ?? [],
  };
}

export type DraftConfirm = {
  customerId: number;
  inquiryText: string;
  lines: { productId: number | null; item: string; qty: string; unit: string }[];
  deliveryTime?: string;
  deliveryPlace?: string;
  incoterm?: string;
  paymentTerms?: string;
  missing?: string[];
};

/** Create the quote from a reviewed draft. Prices come from the price database here, never from the model. */
export async function createQuoteFromDraft(db: DB, actor: Actor, d: DraftConfirm) {
  const q = await createQuote(db, actor, { customerId: d.customerId, inquiryText: d.inquiryText });
  const lines: LineInput[] = [];
  for (const l of d.lines) {
    if (!l.item.trim() && !l.productId) continue;
    if (l.productId) {
      const c = await costProduct(db, {
        productId: l.productId,
        customerId: q.customerId,
        customerType: q.customerType,
        currency: q.currency,
        language: q.language,
        fx: q.fxSnapshot.rates,
      });
      lines.push({ productId: l.productId, description: c.description, unit: c.unit || l.unit, qty: l.qty || "1", unitPrice: c.suggestedPrice, vatRate: c.vatRate });
    } else {
      lines.push({ productId: null, description: l.item.trim(), unit: l.unit, qty: l.qty || "1", unitPrice: null });
    }
  }
  const exportish = q.customerType !== "domestic";
  const notes = [d.deliveryPlace ? `交货地 / Nơi giao: ${d.deliveryPlace}` : "", ...(d.missing?.length ? [`待确认 / Cần hỏi: ${d.missing.join("；")}`] : [])]
    .filter(Boolean)
    .join("\n");
  await saveLines(db, actor, q.id, lines, {
    deliveryTime: d.deliveryTime ?? "",
    notes,
    ...(d.paymentTerms ? { paymentTerms: d.paymentTerms } : {}),
    ...(exportish && d.incoterm ? { incoterm: d.incoterm } : {}),
    ...(exportish && d.deliveryPlace ? { incotermPlace: d.deliveryPlace } : {}),
  });
  return q.id;
}
