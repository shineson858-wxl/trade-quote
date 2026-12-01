/**
 * Google Gemini provider (free tier, for testing). Same data boundary as the Claude provider: only the inquiry,
 * catalogue labels, supplier documents (buyer feature) or a product description are sent. Note that Google may use
 * free-tier content to improve its products, so do not use it for sensitive customer documents.
 */
import { z } from "zod";
import type { AiBackend, Block, Extraction, SupplierQuote } from "./ai";
import type { WebBackend } from "./webPrice";

export const GEMINI_MODEL = () => process.env.GEMINI_MODEL || "gemini-flash-latest";

async function client() {
  const { GoogleGenAI } = await import("@google/genai");
  return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
}

function toParts(blocks: Block[]) {
  return blocks.map((b) =>
    b.type === "text" ? { text: b.text } : { inlineData: { mimeType: b.source.media_type, data: b.source.data } },
  );
}

async function json<T>(system: string, parts: ReturnType<typeof toParts>, schema: z.ZodType<T>): Promise<T | null> {
  const ai = await client();
  const res = await ai.models.generateContent({
    model: GEMINI_MODEL(),
    contents: [{ role: "user", parts }],
    config: {
      systemInstruction: system,
      responseMimeType: "application/json",
      responseJsonSchema: z.toJSONSchema(schema),
    },
  });
  const text = res.text;
  if (!text) return null;
  const parsed = schema.safeParse(JSON.parse(text));
  return parsed.success ? parsed.data : null;
}

export function geminiBackend(prompts: { extract: string; pick: string }, schemas: { Extraction: z.ZodType<Extraction>; Picks: z.ZodType<{ picks: { line: number; productId: number | null }[] }> }): AiBackend {
  return {
    extract: (blocks) => json(prompts.extract, toParts(blocks), schemas.Extraction),
    pick: (prompt) => json(prompts.pick, [{ text: prompt }], schemas.Picks),
  };
}

export function geminiSupplierExtract(system: string, schema: z.ZodType<SupplierQuote>) {
  return (blocks: Block[]) => json(system, toParts(blocks), schema);
}

/** Resolve Google's grounding redirect links to the real pages so offers can be traced. */
async function resolve(uri: string): Promise<string[]> {
  for (const method of ["HEAD", "GET"]) {
    try {
      const r = await fetch(uri, { method, redirect: "manual", signal: AbortSignal.timeout(8000) });
      const loc = r.headers.get("location");
      if (loc) return [loc];
    } catch {
      /* try next */
    }
  }
  // Unresolvable redirect links are dropped: they cannot prove which page the price came from.
  return /vertexaisearch\.cloud\.google\.com/.test(uri) ? [] : [uri];
}

export function geminiWebBackend(system: string): WebBackend {
  return async (prompt) => {
    const ai = await client();
    const res = await ai.models.generateContent({
      model: GEMINI_MODEL(),
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      config: { systemInstruction: system, tools: [{ googleSearch: {} }] },
    });
    const chunks = res.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    const uris = chunks.map((c) => c.web?.uri).filter((u): u is string => !!u);
    const urls = (await Promise.all(uris.map(resolve))).flat();
    return { text: res.text ?? "", urls };
  };
}
