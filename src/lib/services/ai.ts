/**
 * Optional AI split of a customer inquiry into lines. Enabled only when ANTHROPIC_API_KEY is set.
 * Data boundary: only the inquiry text the salesperson pasted is sent. No prices, costs, customer names,
 * tax codes or bank details are ever sent. Any failure (no key, network, refusal) returns null and the
 * local rule-based parser is used instead, so quoting never depends on the model being available.
 */
import { z } from "zod";
import type { ParsedLine } from "./inquiry";

const Lines = z.object({
  lines: z.array(
    z.object({
      item: z.string().describe("Product as the customer wrote it, including brand, model and size; no quantity"),
      qty: z.string().nullable().describe("Quantity as a plain number, or null if not stated"),
      unit: z.string().nullable().describe("Unit as written (cái, bộ, pcs, 个, 米 ...), or null"),
    }),
  ),
  missing: z.array(z.string()).describe("Information the salesperson still needs: delivery date, place, brand, size ..."),
});

const SYSTEM = `You split customer purchase inquiries (Vietnamese, Chinese or English, from email, WeChat or Zalo) into product lines.
Return one line per distinct product. Keep the customer's own wording for the item, including brand, model and size.
Do not translate, guess prices, or add products that are not in the text. Ignore greetings and signatures.`;

export async function aiParseInquiry(text: string): Promise<ParsedLine[] | null> {
  if (!process.env.ANTHROPIC_API_KEY || !text.trim()) return null;
  try {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const { zodOutputFormat } = await import("@anthropic-ai/sdk/helpers/zod");
    const client = new Anthropic({ timeout: 60_000, maxRetries: 1 });
    const response = await client.messages.parse({
      model: process.env.AI_MODEL || "claude-opus-5-5",
      max_tokens: 8000,
      system: SYSTEM,
      output_config: { effort: "low", format: zodOutputFormat(Lines) },
      messages: [{ role: "user", content: text.slice(0, 20000) }],
    });
    if (response.stop_reason === "refusal" || !response.parsed_output) return null;
    return response.parsed_output.lines
      .filter((l) => l.item.trim())
      .map((l) => ({ raw: l.item, text: l.item.trim(), qty: l.qty, unit: l.unit }));
  } catch (e) {
    console.error("AI inquiry parse failed, using local parser", e);
    return null;
  }
}
