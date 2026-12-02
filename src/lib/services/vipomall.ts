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
 * Must map: shop name → supplier, "CN" → supplierCountry, brand, model, variant price + currency, product URL.
 * Set to a real implementation once the API documentation arrives.
 */
let callSearch: ((q: VipoQuery) => Promise<Offer[]>) | null = null;

const browseSearch = async (q: VipoQuery) => {
  const { browseVipomall } = await import("./vipomallBrowse");
  const model = q.query.match(/^Model(?: \/ part number)?:\s*(.+)$/im)?.[1]?.trim() ?? null;
  return browseVipomall(q, model);
};

function activeSearch() {
  if (callSearch) return callSearch;
  if (process.env.VIPOMALL_BROWSE === "1") return browseSearch;
  return null;
}

/** Test hook / future implementation registration. */
export function setVipomallSearch(fn: ((q: VipoQuery) => Promise<Offer[]>) | null) {
  callSearch = fn;
}

export async function searchVipomall(items: VipoQuery[]): Promise<{ results: VipoResult; error: string | null }> {
  const results: VipoResult = new Map();
  const search = activeSearch();
  if (!search) return { results, error: null };
  let error: string | null = null;
  // Sequential and capped: be a polite API client.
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
