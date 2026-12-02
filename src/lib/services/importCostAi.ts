/**
 * AI lookup of import cost standards (duty, import VAT, typical freight/insurance/clearance) from customs and
 * specialist websites, for the test phase (PRD V1.4). The result is saved as a DRAFT import cost profile with its
 * source links; costing ignores it until a manager checks the sources and verifies it.
 * Only the product category / HS code / origin country is sent to the model — no prices.
 */
import { eq } from "drizzle-orm";
import Decimal from "decimal.js";
import { z } from "zod";
import type { DB } from "@/db";
import { auditLog, categories, importCostProfiles } from "@/db/schema";
import { AppError, forbidden, notFound } from "@/lib/errors";
import { canEditPricingRules } from "@/lib/perm";
import { describeAiError } from "./ai";
import { defaultWebBackend, type WebBackend } from "./webPrice";
import type { Actor } from "./quotes";

const Rates = z.object({
  hsCode: z.string().nullable(),
  dutyPct: z.string().nullable(),
  importVatPct: z.string().nullable(),
  freightPct: z.string().nullable(),
  insurancePct: z.string().nullable(),
  clearancePct: z.string().nullable(),
  localDeliveryPct: z.string().nullable(),
  sources: z.array(z.object({ url: z.string(), title: z.string().nullable(), covers: z.string().nullable() })),
  notes: z.array(z.string()).default([]),
});
export type ImportRates = z.infer<typeof Rates>;

export const IMPORT_COST_SYSTEM = `You research Vietnamese import cost standards for a trading company's costing.
Search official customs sources first (customs.gov.vn, the current Vietnamese import tariff / Biểu thuế xuất nhập khẩu, ACFTA Form E preferential rates for goods from China), then specialist logistics and customs-broker websites for typical freight, insurance and clearance costs.
Rules:
- Report percentages as plain numbers without % (e.g. "5" for 5%). Use null when you could not confirm a figure from a page.
- dutyPct: the import duty that applies for the stated origin (use the ACFTA/Form E rate for China when available, and say so in notes).
- importVatPct: Vietnamese import VAT for the goods (usually 8 or 10).
- freightPct / insurancePct / clearancePct / localDeliveryPct: typical costs as a percent of goods value, only if a page supports them.
- Every figure must be backed by an entry in sources (url, page title, and which figure it covers). Never invent sources.
- notes: short Chinese notes on assumptions and what a person should double-check.
End your answer with one JSON code block:
\`\`\`json
{"hsCode":null,"dutyPct":null,"importVatPct":null,"freightPct":null,"insurancePct":null,"clearancePct":null,"localDeliveryPct":null,"sources":[{"url":"","title":"","covers":""}],"notes":[]}
\`\`\``;

const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

export function parseRates(text: string): ImportRates | null {
  const m = text.match(/```json\s*([\s\S]*?)```/i);
  if (!m) return null;
  try {
    return Rates.parse(JSON.parse(m[1]));
  } catch {
    return null;
  }
}

const pctOrZero = (v: string | null) => {
  if (v == null || v === "") return "0";
  try {
    const d = new Decimal(String(v).replace(/[^\d.]/g, ""));
    return d.isFinite() && d.gte(0) && d.lte(100) ? d.toString() : "0";
  } catch {
    return "0";
  }
};

/** Button-triggered lookup; saves a draft profile with sources. Returns its id. */
export async function lookupImportCosts(
  db: DB,
  actor: Actor,
  input: { categoryId: number | null; originCountry: string; hsCode?: string; description?: string },
  given?: WebBackend,
) {
  if (!canEditPricingRules(actor.role)) throw forbidden();
  const [cat] = input.categoryId ? await db.select().from(categories).where(eq(categories.id, input.categoryId)) : [];
  const origin = (input.originCountry || "CN").toUpperCase();
  const what = [
    cat && `Product category: ${cat.nameEn || cat.nameZh} (${cat.nameVi || cat.nameZh})`,
    input.hsCode && `HS code: ${input.hsCode}`,
    input.description && `Goods: ${input.description}`,
    `Country of origin: ${origin}`,
    "Importer: a Vietnamese trading company, goods for resale in Vietnam.",
  ]
    .filter(Boolean)
    .join("\n");
  const backend = given ?? (await defaultWebBackend(IMPORT_COST_SYSTEM));
  if (!backend) throw new AppError("invalid", "未配置 AI 密钥 / Chưa cấu hình AI");
  let out;
  try {
    out = await backend(`Find the current Vietnamese import cost standards for:\n${what}`);
  } catch (e) {
    const why = describeAiError(e);
    console.error("[import costs] lookup failed:", why, e);
    throw new AppError("ai_failed", `AI 查询进口费用失败：${why}`);
  }
  const rates = parseRates(out.text);
  if (!rates) throw new AppError("ai_failed", "AI 没有按要求返回结果，请稍后再试");
  // Keep only sources from sites the search actually opened.
  const seen = new Set(out.urls.map(host).filter(Boolean));
  const sources = rates.sources.filter((s) => /^https?:\/\//i.test(s.url) && (given ? true : seen.has(host(s.url))));
  if (!sources.length) throw new AppError("ai_failed", "AI 没有给出可核对的来源链接，结果不保存");
  const [row] = await db
    .insert(importCostProfiles)
    .values({
      name: `AI 草稿 · ${cat?.nameZh ?? input.hsCode ?? "全部"} · ${origin}`,
      categoryId: input.categoryId,
      originCountry: origin,
      dutyPct: pctOrZero(rates.dutyPct),
      importVatPct: pctOrZero(rates.importVatPct),
      importVatInCost: true,
      freightPct: pctOrZero(rates.freightPct),
      insurancePct: pctOrZero(rates.insurancePct),
      clearancePct: pctOrZero(rates.clearancePct),
      localDeliveryPct: pctOrZero(rates.localDeliveryPct),
      otherPct: "0",
      sourceUrl: sources.map((s) => s.url).join("\n"),
      sourceNote: [
        ...sources.map((s) => `${s.title ?? s.url}${s.covers ? `：${s.covers}` : ""}`),
        ...rates.notes,
        rates.hsCode ? `HS: ${rates.hsCode}` : "",
        `AI 查询于 ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
      ]
        .filter(Boolean)
        .join("\n"),
      status: "draft",
    })
    .returning({ id: importCostProfiles.id });
  await db.insert(auditLog).values({ userId: actor.id, action: "ai_import_costs", entity: "import_cost_profile", entityId: row.id, detail: { sources: sources.length } });
  return row.id;
}

/** A manager checked the sources: the profile starts affecting cost. */
export async function verifyImportProfile(db: DB, actor: Actor, id: number) {
  if (!canEditPricingRules(actor.role)) throw forbidden();
  const [p] = await db.select().from(importCostProfiles).where(eq(importCostProfiles.id, id));
  if (!p) throw notFound();
  await db
    .update(importCostProfiles)
    .set({ status: "verified", verifiedBy: actor.id, verifiedAt: new Date(), name: p.name.replace(/^AI 草稿 · /, "AI 已核实 · ") })
    .where(eq(importCostProfiles.id, id));
  await db.insert(auditLog).values({ userId: actor.id, action: "verify", entity: "import_cost_profile", entityId: id });
}
