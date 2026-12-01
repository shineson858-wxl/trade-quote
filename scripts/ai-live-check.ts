/**
 * Live check of the configured AI provider against the demo database (costs a few API calls).
 * Usage: npx tsx --env-file=.env.local scripts/ai-live-check.ts
 */
import { openPglite } from "../src/db";
import { seedDemo } from "../src/lib/seed";
import { aiProvider } from "../src/lib/services/ai";
import { buildDraft } from "../src/lib/services/autofill";
import { searchWebPrices } from "../src/lib/services/webPrice";

const db = await openPglite("memory://");
const seed = await seedDemo(db);
console.log("provider:", aiProvider());

const t0 = Date.now();
const draft = await buildDraft(db, {
  text: `Kính gửi anh chị,
Công ty TNHH Sample Việt Nam cần báo giá:
1. Cút thép ren 40mm Tiền Phong - 200 cái
2. Màn hình Dell 24 inch P2422H - 5 cái
3. PLC Siemens S7-1200 CPU 1214C - 2 bộ
4. Van bướm DN100 - 3 cái
Giao hàng tại Bắc Ninh trong 2 tuần. Cảm ơn!`,
  files: [],
}, undefined, { web: true });
console.log(`\n[inquiry pre-fill] ${((Date.now() - t0) / 1000).toFixed(1)}s source=${draft.source} customerId=${draft.customerId}`);
for (const l of draft.lines) {
  console.log(`  ${l.qty} ${l.unit} | ${l.brand ?? "-"} | ${l.item} → product ${l.productId ?? "none"} (${l.matchedBy ?? "-"})`);
  const o = l.web && l.web.chosen != null ? l.web.offers[l.web.chosen] : null;
  if (o) console.log(`      web: ${o.brand} · ${o.supplier} · ${o.price} ${o.currency} · ${o.url}`);
  else if (l.web) console.log(`      web: none — ${l.web.reason ?? ""} ${l.web.offers.map((x) => x.problems.join("/")).join(" | ")}`);
}
console.log("  web error:", draft.webError);
console.log("  delivery:", draft.deliveryTime, "|", draft.deliveryPlace, "| missing:", draft.missing.join("; "));

if (process.argv.includes("--skip-single")) process.exit(0);
const t1 = Date.now();
const u = seed.users.sales1;
const web = await searchWebPrices(db, { id: u.id, role: u.role, name: u.name }, seed.products["SIE-S7-1200"]);
console.log(`\n[web price] ${((Date.now() - t1) / 1000).toFixed(1)}s offers=${web.offers.length} usable=${web.offers.filter((o) => o.ok).length}`);
for (const o of web.offers) console.log(`  ${o.ok ? "OK " : "NO "} ${o.supplier} | ${o.brand} ${o.model ?? ""} | ${o.price} ${o.currency} | ${o.url} ${o.ok ? "" : "← " + o.problems.join("; ")}`);
if (web.notes.length) console.log("  notes:", web.notes.join("; "));
process.exit(0);
