/**
 * Turn a pasted customer inquiry into candidate quote lines and match them to products.
 * The local parser always runs. An optional AI parser (see ai.ts) may replace the line split;
 * it only ever receives the inquiry text and product names — never prices, costs or customer data.
 */
import { eq } from "drizzle-orm";
import type { DB } from "@/db";
import { brands, products } from "@/db/schema";

export type ParsedLine = { raw: string; text: string; qty: string | null; unit: string | null };
export type Candidate = { productId: number; sku: string; label: string; unit: string; score: number };
export type MatchedLine = ParsedLine & { candidates: Candidate[] };

const UNITS = [
  "cái", "chiếc", "bộ", "cuộn", "mét", "md", "m", "kg", "tấn", "hộp", "thùng", "cây", "ống",
  "pcs", "pc", "set", "sets", "unit", "units", "roll", "box", "ea",
  "个", "台", "套", "只", "件", "米", "根", "箱", "卷", "支", "块", "把", "片",
];
const unitRe = UNITS.map((u) => u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");

export function stripDiacritics(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");
}
export function norm(s: string) {
  return stripDiacritics(s).toLowerCase().replace(/[φΦ]/g, "phi").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function parseInquiry(text: string): ParsedLine[] {
  const lines = text
    .split(/\r?\n|;|；/)
    .map((l) => l.trim())
    .filter((l) => l.length > 1);
  const out: ParsedLine[] = [];
  for (const raw of lines) {
    let s = raw.replace(/^\s*(\d+[.)、]|[-*•])\s*/, "");
    let qty: string | null = null;
    let unit: string | null = null;
    const patterns = [
      new RegExp(`(?:sl|số lượng|qty|quantity|数量)\\s*[:：]?\\s*(\\d+(?:[.,]\\d+)?)\\s*(${unitRe})?`, "iu"),
      new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(${unitRe})(?![\\p{L}])`, "iu"),
      /[x×*]\s*(\d+(?:[.,]\d+)?)\s*$/iu,
    ];
    for (const re of patterns) {
      const m = s.match(re);
      if (m) {
        qty = m[1].replace(",", ".");
        unit = m[2] ?? null;
        s = (s.slice(0, m.index) + " " + s.slice((m.index ?? 0) + m[0].length)).replace(/\s+/g, " ").trim();
        break;
      }
    }
    s = s.replace(/[,，:：\-–]+$/u, "").trim();
    if (s) out.push({ raw, text: s, qty, unit });
  }
  return out;
}

function grams(s: string): Set<string> {
  const g = new Set<string>();
  for (const tok of s.split(" ")) {
    if (!tok) continue;
    if (/[一-鿿]/.test(tok)) {
      for (const ch of tok) g.add(ch);
      for (let i = 0; i < tok.length - 1; i++) g.add(tok.slice(i, i + 2));
    } else {
      g.add(tok);
    }
  }
  return g;
}

function similarity(query: string, target: string) {
  const a = grams(norm(query));
  const b = grams(norm(target));
  if (!a.size || !b.size) return 0;
  let hit = 0;
  for (const x of a) if (b.has(x)) hit += x.length > 1 ? 2 : 1;
  let total = 0;
  for (const x of a) total += x.length > 1 ? 2 : 1;
  return hit / total;
}

export async function productIndex(db: DB) {
  const rows = await db
    .select({ p: products, brand: brands.name })
    .from(products)
    .innerJoin(brands, eq(brands.id, products.brandId))
    .where(eq(products.active, true));
  return rows.map(({ p, brand }) => ({
    productId: p.id,
    sku: p.sku,
    unit: p.unit,
    brand,
    model: p.model,
    label: [p.nameZh, p.nameVi, brand, p.model, p.spec].filter(Boolean).join(" · "),
    haystacks: [[brand, p.model, p.nameZh, p.nameVi, p.nameEn, p.spec].join(" "), p.sku, p.model, `${p.nameZh} ${p.spec}`, `${p.nameVi} ${p.spec}`, `${p.nameEn} ${p.spec}`, `${brand} ${p.model}`, ...p.aliases.split("|")].filter(Boolean),
  }));
}

export function matchLine(text: string, index: Awaited<ReturnType<typeof productIndex>>, top = 3, min = 0.34): Candidate[] {
  return index
    .map((p) => ({
      productId: p.productId,
      sku: p.sku,
      label: p.label,
      unit: p.unit,
      score: Math.max(...p.haystacks.map((h) => similarity(text, h))),
    }))
    .filter((c) => c.score >= min)
    .sort((a, b) => b.score - a.score)
    .slice(0, top)
    .map((c) => ({ ...c, score: Math.round(c.score * 100) / 100 }));
}

export async function matchInquiry(db: DB, text: string, parsed?: ParsedLine[]): Promise<MatchedLine[]> {
  const index = await productIndex(db);
  return (parsed ?? parseInquiry(text)).map((l) => ({ ...l, candidates: matchLine(l.text, index) }));
}
