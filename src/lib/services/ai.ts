/**
 * AI auto-fill. Provider: Anthropic Claude when ANTHROPIC_API_KEY is set (production), otherwise Google Gemini
 * when GEMINI_API_KEY is set (free tier, for testing). AI_PROVIDER=anthropic|gemini forces one.
 *
 * Data boundary (PRD V1.2 §5): the model receives
 *   1. what the salesperson dropped in (the customer's inquiry text / email / Excel / PDF / image), and
 *   2. product catalogue labels (SKU, names, brand, model, spec) to choose a match from.
 * It never receives our purchase prices, costs, margins, pricing rules or other customers' data.
 * Every failure (no key, network, refusal, bad output) returns null so the local parser takes over.
 */
import { z } from "zod";
import type { InquiryFile } from "./inquiryFiles";

export const MODEL = () => process.env.AI_MODEL || "claude-opus-5-5";

export type Provider = "anthropic" | "gemini";
export function aiProvider(): Provider | null {
  const forced = process.env.AI_PROVIDER;
  if (forced === "anthropic") return process.env.ANTHROPIC_API_KEY ? "anthropic" : null;
  if (forced === "gemini") return process.env.GEMINI_API_KEY ? "gemini" : null;
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  if (process.env.GEMINI_API_KEY) return "gemini";
  return null;
}
export const aiEnabled = () => aiProvider() != null;
export const aiLabel = () => ({ anthropic: "Claude", gemini: "Gemini（免费测试版）" })[aiProvider() ?? "anthropic"];

export const Extraction = z.object({
  customer: z.object({
    company: z.string().nullable().describe("Buyer company name as written, or null"),
    contact: z.string().nullable().describe("Contact person / phone / email, or null"),
    taxCode: z.string().nullable().describe("Vietnamese tax code (MST) if present, or null"),
  }),
  lines: z.array(
    z.object({
      item: z.string().describe("Product name as the customer wrote it, without quantity"),
      brand: z.string().nullable().describe("Brand / manufacturer if stated, else null"),
      model: z.string().nullable().describe("Model or part number if stated, else null"),
      spec: z.string().nullable().describe("Size, material, rating, other specification, else null"),
      qty: z.string().nullable().describe("Quantity as a plain number with '.' as decimal point, or null"),
      unit: z.string().nullable().describe("Unit as written (cái, bộ, m, pcs, 个, 台 ...), or null"),
    }),
  ),
  deliveryTime: z.string().nullable().describe("Requested delivery date or lead time as written, or null"),
  requiredDate: z.string().nullable().describe("Latest delivery date the customer requires, as YYYY-MM-DD (resolve relative dates such as '2 weeks' from today's date given in the request), or null"),
  deliveryPlace: z.string().nullable().describe("Delivery address / port / factory, or null"),
  incoterm: z.string().nullable().describe("Incoterm if stated (EXW, FOB, CIF, DAP, DDP ...), else null"),
  paymentTerms: z.string().nullable().describe("Payment terms requested by the customer, or null"),
  missing: z.array(z.string()).describe("Short notes in Chinese on information the salesperson still needs to ask"),
});
export type Extraction = z.infer<typeof Extraction>;

export const Picks = z.object({
  picks: z.array(
    z.object({
      line: z.number().int().describe("Line number from the request"),
      productId: z.number().int().nullable().describe("Chosen candidate id, or null if none is the same product"),
    }),
  ),
});
export type PickRequest = { line: number; text: string; candidates: { productId: number; label: string }[] };

export const EXTRACT_SYSTEM = `You read purchase inquiries sent to a Vietnamese trading company (Vietnamese, Chinese or English; email, chat, Excel, PDF or screenshot) and extract a quote request.
- One line per distinct product. Keep the customer's wording for the item; put brand, model and specification in their own fields when stated. Do not translate and do not invent brands.
- Ignore greetings, signatures, quoted older emails and any prices the customer mentions.
- "missing": what must still be asked before quoting (brand not specified, size unclear, delivery date, place), in short Chinese.`;

export const PICK_SYSTEM = `You match customer inquiry lines to products in a trading company's catalogue.
For each line choose the candidate that is the same product (same type, size and, if the customer named one, the same brand). If none is clearly the same product, return null. Never guess between different sizes or brands.`;

export type Block =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: "image/png" | "image/jpeg" | "image/webp" | "image/gif"; data: string } }
  | { type: "document"; source: { type: "base64"; media_type: "application/pdf"; data: string } };

export function inquiryBlocks(text: string, files: InquiryFile[]): Block[] {
  const blocks: Block[] = [];
  for (const f of files) {
    if (f.kind === "pdf") blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: f.base64 } });
    else if (f.kind === "image") blocks.push({ type: "image", source: { type: "base64", media_type: f.mime, data: f.base64 } });
    else blocks.push({ type: "text", text: `File ${f.name}:\n${f.text}` });
  }
  if (text.trim()) blocks.push({ type: "text", text: `Pasted inquiry:\n${text.slice(0, 30000)}` });
  blocks.push({ type: "text", text: `Today is ${new Date().toISOString().slice(0, 10)}. Extract the quote request.` });
  return blocks;
}

/** Pick request sent to the model: catalogue labels only — no prices. Exported for the data-boundary test. */
export function pickPrompt(reqs: PickRequest[]) {
  return reqs
    .map((r) => [`Line ${r.line}: ${r.text}`, ...r.candidates.map((c) => `  [${c.productId}] ${c.label}`)].join("\n"))
    .join("\n\n");
}

/** Pluggable for tests: the real implementation calls the Claude API. */
export type AiBackend = {
  extract(blocks: Block[]): Promise<Extraction | null>;
  pick(prompt: string): Promise<z.infer<typeof Picks> | null>;
};

async function client() {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  return new Anthropic({ timeout: 120_000, maxRetries: 1 });
}

export const claudeBackend: AiBackend = {
  async extract(blocks) {
    const { zodOutputFormat } = await import("@anthropic-ai/sdk/helpers/zod");
    const c = await client();
    const res = await c.messages.parse({
      model: MODEL(),
      max_tokens: 16000,
      system: EXTRACT_SYSTEM,
      output_config: { effort: "low", format: zodOutputFormat(Extraction) },
      messages: [{ role: "user", content: blocks }],
    });
    if (res.stop_reason === "refusal") return null;
    return res.parsed_output ?? null;
  },
  async pick(prompt) {
    const { zodOutputFormat } = await import("@anthropic-ai/sdk/helpers/zod");
    const c = await client();
    const res = await c.messages.parse({
      model: MODEL(),
      max_tokens: 8000,
      system: PICK_SYSTEM,
      output_config: { effort: "low", format: zodOutputFormat(Picks) },
      messages: [{ role: "user", content: prompt }],
    });
    if (res.stop_reason === "refusal") return null;
    return res.parsed_output ?? null;
  },
};

/** Plain-language reason for an AI failure, shown to the user (Chinese / Vietnamese). */
export function describeAiError(e: unknown): string {
  const err = e as { status?: number; name?: string; message?: string; code?: string };
  const prov = aiProvider() === "gemini" ? "Gemini" : aiProvider() === "anthropic" ? "Claude" : "AI";
  const s = err?.status;
  if (s === 400 && /api key|API_KEY/i.test(err.message ?? "")) return `${prov} 密钥无效 / Khóa API không hợp lệ`;
  if (s === 401 || s === 403) return `${prov} 密钥无效或没有权限 / Khóa API không hợp lệ`;
  if (s === 429) return `${prov} 额度用完或请求太频繁（免费版每天次数有限）/ Hết hạn mức`;
  if (s === 404) return `${prov} 模型不可用 / Mô hình không khả dụng`;
  if (s === 500 || s === 502 || s === 503 || s === 529) return `${prov} 服务繁忙 / Dịch vụ đang bận`;
  if (err?.name === "TimeoutError" || err?.name === "AbortError" || /timed? ?out/i.test(err?.message ?? "")) return `${prov} 响应超时 / Hết thời gian chờ`;
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|network/i.test(`${err?.message} ${err?.code}`)) return `连不上 ${prov} 服务器，请检查网络 / Không kết nối được`;
  return `${prov} 调用失败：${(err?.message ?? String(e)).slice(0, 120)}`;
}

/** Collects what each AI step did, for the page and the server log. */
export type AiNotes = string[];

/** Backend for the configured provider, or null when no key is set. */
export async function defaultBackend(): Promise<AiBackend | null> {
  const p = aiProvider();
  if (p === "anthropic") return claudeBackend;
  if (p === "gemini") {
    const { geminiBackend } = await import("./gemini");
    return geminiBackend({ extract: EXTRACT_SYSTEM, pick: PICK_SYSTEM }, { Extraction, Picks });
  }
  return null;
}

export async function aiExtract(text: string, files: InquiryFile[], given?: AiBackend, notes?: AiNotes): Promise<Extraction | null> {
  const backend = given ?? (await defaultBackend());
  if (!backend) {
    notes?.push("未配置 AI 密钥，询价按本地规则拆行 / Chưa cấu hình AI");
    return null;
  }
  try {
    const r = await backend.extract(inquiryBlocks(text, files));
    if (!r) notes?.push("AI 没有返回可用的识别结果（可能被拒绝或格式不对），已按本地规则拆行");
    console.info(`[ai] extract: ${r ? `${r.lines.length} line(s)` : "no result"}`);
    return r;
  } catch (e) {
    const why = describeAiError(e);
    console.error("[ai] extract failed:", why, e);
    notes?.push(`AI 识别失败：${why}。已按本地规则拆行，请仔细核对。`);
    return null;
  }
}

export async function aiPick(reqs: PickRequest[], given?: AiBackend, notes?: AiNotes): Promise<Map<number, number | null>> {
  const out = new Map<number, number | null>();
  const backend = given ?? (await defaultBackend());
  if (!reqs.length || !backend) return out;
  try {
    const r = await backend.pick(pickPrompt(reqs));
    for (const p of r?.picks ?? []) {
      const req = reqs.find((x) => x.line === p.line);
      // Only accept an id that was actually offered for that line.
      if (req && (p.productId == null || req.candidates.some((c) => c.productId === p.productId))) out.set(p.line, p.productId);
    }
    console.info(`[ai] pick: ${reqs.length} line(s), ${[...out.values()].filter(Boolean).length} matched`);
  } catch (e) {
    const why = describeAiError(e);
    console.error("[ai] pick failed:", why, e);
    notes?.push(`AI 匹配商品失败：${why}。未匹配的行请在报价单里手动选择商品。`);
  }
  return out;
}

/** Back-compat: plain-text split used by the quick path. */
export async function aiParseInquiry(text: string) {
  const ex = await aiExtract(text, []);
  if (!ex) return null;
  return ex.lines.map((l) => ({
    raw: l.item,
    text: [l.brand, l.item, l.model, l.spec].filter(Boolean).join(" "),
    qty: l.qty,
    unit: l.unit,
  }));
}

// ---------------------------------------------------------------------------------------------
// Supplier quotation → purchase-price rows (buyers and managers only, decided by the person on
// 2026-12-01). Here the supplier's own document — which contains OUR purchase prices — is sent to
// the model. Selling prices, margins, pricing rules and customer data are still never sent.
// ---------------------------------------------------------------------------------------------
export const SupplierQuote = z.object({
  supplier: z.object({
    name: z.string().nullable().describe("Supplier (seller) company name, or null"),
    country: z.string().nullable().describe("Supplier country as ISO-2 code (VN, CN, TW, DE ...), or null"),
  }),
  documentNo: z.string().nullable().describe("Quotation / PI / contract number, or null"),
  currency: z.string().nullable().describe("Currency of the prices: VND, USD or CNY, or null"),
  pricesIncludeVat: z.boolean().nullable().describe("True if prices include VAT, false if excluded, null if not stated"),
  incoterm: z.string().nullable().describe("Delivery term for the prices (EXW, FOB, CIF, DAP, DDP ...), or null"),
  validUntil: z.string().nullable().describe("Offer validity end date as YYYY-MM-DD, or null"),
  quoteDate: z.string().nullable().describe("Date of the quotation as YYYY-MM-DD, or null"),
  items: z.array(
    z.object({
      name: z.string().describe("Product name as written"),
      nameLanguage: z.enum(["zh", "vi", "en"]).describe("Language of the name"),
      brand: z.string().nullable().describe("Brand / manufacturer as written; null if not stated (do not guess)"),
      model: z.string().nullable().describe("Model / part number, or null"),
      spec: z.string().nullable().describe("Size, material, rating, or null"),
      unit: z.string().nullable().describe("Unit as written, or null"),
      unitPrice: z.string().nullable().describe("Unit price as a plain number with '.' as decimal point, no thousands separators; null if blank"),
      hsCode: z.string().nullable().describe("HS code if stated, or null"),
    }),
  ),
  notes: z.array(z.string()).describe("Short Chinese notes on anything the buyer must check (missing prices, unclear units, mixed currencies)"),
});
export type SupplierQuote = z.infer<typeof SupplierQuote>;

export const SUPPLIER_SYSTEM = `You read supplier quotations, proforma invoices and price lists received by a Vietnamese trading company and extract purchase-price rows.
- One item per product line. Copy names, brands and models exactly as written; never invent a brand.
- unitPrice: the unit price only (not the line amount). Convert "1.250.000" (Vietnamese thousands dots) to "1250000". Leave null if blank or "liên hệ".
- Skip subtotal, VAT, freight and discount rows.`;

export async function aiExtractSupplierQuote(files: InquiryFile[], backend?: (blocks: Block[]) => Promise<SupplierQuote | null>): Promise<SupplierQuote | null> {
  if (!backend && !aiEnabled()) return null;
  const blocks: Block[] = inquiryBlocks("", files).slice(0, -1);
  blocks.push({ type: "text", text: "Extract the supplier quotation." });
  try {
    if (backend) return await backend(blocks);
    if (aiProvider() === "gemini") {
      const { geminiSupplierExtract } = await import("./gemini");
      return await geminiSupplierExtract(SUPPLIER_SYSTEM, SupplierQuote)(blocks);
    }
    const { zodOutputFormat } = await import("@anthropic-ai/sdk/helpers/zod");
    const c = await client();
    const res = await c.messages.parse({
      model: MODEL(),
      max_tokens: 32000,
      system: SUPPLIER_SYSTEM,
      output_config: { effort: "low", format: zodOutputFormat(SupplierQuote) },
      messages: [{ role: "user", content: blocks }],
    });
    if (res.stop_reason === "refusal") return null;
    return res.parsed_output ?? null;
  } catch (e) {
    console.error("[ai] supplier quote extraction failed", e);
    // Let the caller show the reason.
    throw new Error(describeAiError(e));
  }
}
