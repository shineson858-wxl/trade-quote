/**
 * VipoMall "browse like a normal user" mode (step 1, until the partner API is delivered).
 * Allowed by the cooperation agreement for the contracting company with interface permission (confirmed by the
 * person on 2026-12-02); the data is for the company's own use only and must not be shared with third parties.
 *
 * A headless browser opens the public search page, then up to 3 product pages, the same way a person would,
 * one page at a time with pauses. It reads the variant price that matches the model, the seller and the page link.
 */
import type { Offer } from "./webPrice";
import type { VipoQuery } from "./vipomall";
import { norm } from "./inquiry";

const BASE = "https://vipomall.vn";
const MAX_DETAILS = 3;
const PAUSE_MS = 1500;

type Card = { title: string; listPrice: string; url: string | null; flag: string };
type Detail = { title: string; seller: string; shop: string; variants: { name: string; price: string }[]; chinese: boolean };

export function keywordFor(q: VipoQuery) {
  const get = (k: string) => q.query.match(new RegExp(`^${k}:\\s*(.+)$`, "mi"))?.[1]?.trim() ?? "";
  const model = get("Model(?: / part number)?");
  if (model) return [q.brand, model].join(" ").slice(0, 80);
  const name = get("Name \\(ZH\\)") || get("Product") || get("Name \\(EN\\)") || get("Name \\(VI\\)");
  return [q.brand, model || name].filter(Boolean).join(" ").slice(0, 80);
}

/** VipoMall flag file prefix → ISO country. Unknown flags default to CN (most VipoMall goods come from Taobao/1688). */
export function countryOf(flag: string): string | null {
  const map: Record<string, string> = { zh: "CN", cn: "CN", ko: "KR", kr: "KR", ja: "JP", jp: "JP", vi: "VN", vn: "VN" };
  return flag ? (map[flag] ?? null) : null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const vnd = (s: string) => s.replace(/[^\d]/g, "");
const compact = (s: string) => norm(s).replace(/\s+/g, "");

/** Pick the variant whose name contains the model (ignoring spaces, dashes and case). */
/** Second-hand, refurbished or recycled goods are never a valid price reference for new products. */
export const NOT_NEW = /đã qua sử dụng|qua sử dụng|tái chế|(^|[\s,(\-])cũ($|[\s,.)\-])|二手|回收|翻新|拆机|\bused\b|refurbish|second[- ]hand/i;

export function pickVariant(variants: Detail["variants"], model: string | null) {
  variants = variants.filter((v) => !NOT_NEW.test(v.name));
  if (model) {
    // The model must appear as a whole code: P2422H matches "P2422H 24inch" but not "P2422HE".
    // compact() leaves only letters and digits, and norm() turns every separator into one space.
    const re = new RegExp(`(^|[^a-z0-9])${compact(model).split("").join(" ?")}($|[^a-z0-9])`);
    const hit = variants.find((v) => re.test(norm(v.name)));
    if (hit) return hit;
    return null;
  }
  return variants.length === 1 ? variants[0] : null;
}

/** Parse the product page's visible text: seller, shop, and "variant / (N SP có sẵn) / price đ" triples. */
export function parseDetailText(text: string, title: string): Detail {
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const seller = lines.find((l) => l.startsWith("Nhà bán:"))?.replace(/^Nhà bán:\s*/, "").trim() ?? "";
  const shopLine = lines.find((l) => /Xem shop$/.test(l));
  const shop = shopLine ? shopLine.replace(/Xem shop$/, "").trim() : "";
  const variants: Detail["variants"] = [];
  for (let i = 0; i + 2 < lines.length; i++) {
    if (/^\(\d+ SP có sẵn\)$/.test(lines[i + 1]) && /^[\d.]+ đ$/.test(lines[i + 2])) {
      variants.push({ name: lines[i].replace(/\.$/, ""), price: vnd(lines[i + 2]) });
    }
  }
  return { title, seller, shop, variants, chinese: false };
}

export async function browseVipomall(q: VipoQuery, model: string | null): Promise<Offer[]> {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({
    channel: process.env.VIPOMALL_BROWSER_CHANNEL || "msedge",
    headless: true,
    // Keep the background browser small: this runs beside the app on modest office PCs.
    args: ["--disable-gpu", "--disable-extensions", "--disable-dev-shm-usage", "--renderer-process-limit=1", "--js-flags=--max-old-space-size=256"],
  });
  try {
    const ctx = await browser.newContext({ locale: "vi-VN", viewport: { width: 1000, height: 800 } });
    // Only the page text is needed: skip images, fonts, media and third-party widgets.
    await ctx.route("**/*", (route) => {
      const r = route.request();
      const host = new URL(r.url()).hostname;
      if (["image", "font", "media"].includes(r.resourceType())) return route.abort();
      if (r.resourceType() === "script" && !host.endsWith("vipomall.vn")) return route.abort();
      return route.continue();
    });
    // Product cards open in a new tab via window.open; record the URL instead of opening tabs.
    await ctx.addInitScript(() => {
      (window as unknown as { __opened: string[] }).__opened = [];
      window.open = ((u?: string | URL) => {
        (window as unknown as { __opened: string[] }).__opened.push(String(u));
        return null;
      }) as typeof window.open;
    });
    const page = await ctx.newPage();
    const keyword = keywordFor(q);
    // The results load after the page shell; give a slow first load one more try.
    for (let attempt = 0; attempt < 2; attempt++) {
      await page.goto(`${BASE}/tim-kiem?keyword=${encodeURIComponent(keyword)}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      const found = await page.waitForSelector("a span[title]", { timeout: 25_000 }).then(() => true, () => false);
      if (found) break;
      await sleep(PAUSE_MS);
    }

    const cards: Card[] = await page.evaluate(async () => {
      const w = window as unknown as { __opened: string[] };
      const out: { title: string; listPrice: string; url: string | null; flag: string }[] = [];
      const anchors = [...document.querySelectorAll("a")].filter((a) => a.querySelector("span[title]") && /đ/.test(a.textContent || ""));
      for (const a of anchors.slice(0, 12)) {
        const title = a.querySelector("span[title]")?.getAttribute("title") ?? "";
        // Each card shows the source country's flag (zhFlag, koFlag, jaFlag, viFlag ...).
        const flag = a.querySelector('img[src*="Flag"]')?.getAttribute("src")?.match(/([a-z]{2})Flag/i)?.[1]?.toLowerCase() ?? "";
        const listPrice = [...a.querySelectorAll("span")].map((s) => s.textContent || "").find((t) => /đ\s*$/.test(t)) ?? "";
        const before = w.__opened.length;
        a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
        await new Promise((r) => setTimeout(r, 150));
        out.push({ title, listPrice, flag, url: w.__opened.length > before ? w.__opened[w.__opened.length - 1] : null });
      }
      return out;
    });

    console.info(`[vipomall] keyword "${keyword}", model ${model ?? "-"}: ${cards.length} card(s), ${cards.filter((c) => c.url).length} with link`);
    if (process.env.VIPOMALL_DEBUG) console.log("vipomall cards", JSON.stringify(cards.slice(0, 6)));
    // Only cards that name the brand (and the model when we have one) are worth opening.
    const b = compact(q.brand);
    const m = model ? compact(model) : null;
    const relevant = cards.filter((c) => c.url && !NOT_NEW.test(c.title) && compact(c.title).includes(b) && (!m || compact(c.title).includes(m.slice(0, Math.min(m.length, 8)))));
    const offers: Offer[] = [];
    for (const c of relevant.slice(0, MAX_DETAILS)) {
      await sleep(PAUSE_MS);
      const url = new URL(c.url!, BASE).toString();
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      // Variant prices render after the page shell; wait for them, not just the seller line.
      await page.waitForFunction(() => /\(\d+ SP có sẵn\)/.test(document.body.innerText), undefined, { timeout: 30_000 }).catch(() => null);
      const { text, title, chinese } = await page.evaluate(() => ({
        text: document.body.innerText,
        title: document.title.replace(/\s*\|\s*Vipo Mall\s*$/, ""),
        chinese: !!document.querySelector('img[src*="zhFlag"]'),
      }));
      const d = parseDetailText(text, title);
      const v = pickVariant(d.variants, model);
      console.info(`[vipomall] ${url.slice(0, 60)}…: ${d.variants.length} variant(s), match ${v ? v.name : "none"}`);
      if (!v) continue;
      offers.push({
        supplier: d.shop || d.seller || null,
        supplierCountry: countryOf(c.flag) ?? "CN",
        brand: q.brand,
        model: v.name,
        productTitle: d.title,
        price: v.price,
        currency: "VND",
        priceIncludesVat: null,
        terms: `VipoMall 规格「${v.name}」；卖家 ${d.seller || "?"}；价格为平台人民币折算越南盾，不含国际运费和进口费用`,
        url,
        pageTitle: d.title,
        source: "vipomall",
      });
    }
    return offers.sort((x, y) => Number(x.price) - Number(y.price));
  } finally {
    await browser.close();
  }
}
