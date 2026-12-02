/**
 * Google Gemini provider (free tier, for testing). Same data boundary as the Claude provider: only the inquiry,
 * catalogue labels, supplier documents (buyer feature) or a product description are sent. Note that Google may use
 * free-tier content to improve its products, so do not use it for sensitive customer documents.
 */
import { z } from "zod";
import type { AiBackend, Block, Extraction, SupplierQuote } from "./ai";
import type { WebBackend } from "./webPrice";

// Free tier: flash-lite answers in about 1 s while flash is often overloaded (503), so lite goes first.
export const GEMINI_MODEL = () => process.env.GEMINI_MODEL || "gemini-flash-lite-latest";
// The free tier is often overloaded (503); fall back to the lighter model rather than fail.
const FALLBACK_MODEL = "gemini-flash-latest";

async function generate<T>(fn: (model: string) => Promise<T>): Promise<T> {
  const models = [...new Set([GEMINI_MODEL(), FALLBACK_MODEL])];
  let last: unknown;
  for (const m of models) {
    try {
      return await fn(m);
    } catch (e) {
      last = e;
      const status = (e as { status?: number }).status;
      if (status !== 503 && status !== 429 && status !== 404) throw e;
    }
  }
  throw last;
}

type GeminiResponse = {
  candidates?: { content?: { parts?: { text?: string }[] }; groundingMetadata?: { groundingChunks?: { web?: { uri?: string } }[] } }[];
};

class GeminiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/**
 * Direct REST call. The @google/genai SDK sends the new "AQ." style AI Studio keys as an OAuth token,
 * which the API rejects (ACCESS_TOKEN_TYPE_UNSUPPORTED); the x-goog-api-key header works for both key styles.
 */
async function call(model: string, body: object): Promise<GeminiResponse> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new GeminiError(res.status, `Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as GeminiResponse;
}

const textOf = (r: GeminiResponse) => (r.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");

function toParts(blocks: Block[]) {
  return blocks.map((b) =>
    b.type === "text" ? { text: b.text } : { inlineData: { mimeType: b.source.media_type, data: b.source.data } },
  );
}

async function json<T>(system: string, parts: ReturnType<typeof toParts>, schema: z.ZodType<T>): Promise<T | null> {
  const res = await generate((model) =>
    call(model, {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts }],
      generationConfig: { responseMimeType: "application/json", responseJsonSchema: z.toJSONSchema(schema) },
    }),
  );
  const text = textOf(res);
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
    const res = await generate((model) =>
      call(model, {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
      }),
    );
    const chunks = res.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    const uris = chunks.map((c) => c.web?.uri).filter((u): u is string => !!u);
    const urls = (await Promise.all(uris.map(resolve))).flat();
    return { text: textOf(res), urls };
  };
}
