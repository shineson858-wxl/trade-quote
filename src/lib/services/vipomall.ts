/**
 * VipoMall (vipomall.vn) price source, used through the official partner API under the signed cooperation
 * agreement (automated access granted to the contracting company only; not to be shared with affiliates or third
 * parties). The adapter is the only place that knows the API: the rest of the system sees `Offer`s.
 *
 * Modes:
 *  - VIPOMALL_BROWSE=1 (step 1, now): browse the public site like a normal user (vipomallBrowse.ts).
 *  - Partner API (step 2): waiting for documentation; register it with setVipomallSearch when it arrives.
 * With neither, the source is skipped and lookups go straight to AI web search.
 */
import type { Offer } from "./webPrice";

export type VipoQuery = { line: number; query: string; brand: string };
export type VipoResult = Map<number, Offer[]>;

export const vipomallEnabled = () => !!activeSearch();

/**
 * Search one product and return offers for the exact variant (not the cheapest-variant list price).
 * Must map: shop name → supplier, source country, brand, model, variant price + currency, product URL.
 * Set to the partner API implementation once its documentation arrives.
 */
let callSearch: ((q: VipoQuery) => Promise<Offer[]>) | null = null;

const PART_NUMBER = /\b(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])[A-Z0-9]+(?:-[A-Z0-9]+)+\b/i;

/** The model field if present; otherwise a part-number-looking token (letters and digits joined by dashes). */
export function modelOf(query: string): string | null {
  return query.match(/^Model(?: \/ part number)?:\s*(.+)$/im)?.[1]?.trim() ?? query.match(PART_NUMBER)?.[0] ?? null;
}

const browseSearch = async (q: VipoQuery) => {
  const { browseVipomall } = await import("./vipomallBrowse");
  const model = modelOf(q.query);
  return browseVipomall(model ? { ...q, query: `${q.query}\nModel: ${model}` } : q, model);
};

function activeSearch() {
  if (callSearch) return callSearch;
  if (process.env.VIPOMALL_BROWSE === "1") return browseSearch;
  return null;
}

/** Test hook / partner API registration. */
export function setVipomallSearch(fn: ((q: VipoQuery) => Promise<Offer[]>) | null) {
  callSearch = fn;
}

export async function searchVipomall(items: VipoQuery[]): Promise<{ results: VipoResult; error: string | null }> {
  const results: VipoResult = new Map();
  const search = activeSearch();
  if (!search) return { results, error: null };
  let error: string | null = null;
  // Sequential and capped: one page at a time, like a person.
  for (const it of items.slice(0, 15)) {
    try {
      results.set(it.line, await search(it));
    } catch (e) {
      console.error("VipoMall search failed", e);
      error = "VipoMall 查价失败，已改用其它来源";
    }
  }
  return { results, error };
}
