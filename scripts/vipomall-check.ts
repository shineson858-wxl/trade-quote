/** Live check of VipoMall browse mode. Usage: npx tsx scripts/vipomall-check.ts "Siemens" "6ES7212-1AG50" */
import { browseVipomall, keywordFor } from "../src/lib/services/vipomallBrowse";

const [brand = "Siemens", model = "6ES7212-1AG50"] = process.argv.slice(2);
const q = { line: 1, brand, query: `Brand: ${brand}\nModel / part number: ${model}` };
console.log("keyword:", keywordFor(q));
const t = Date.now();
const offers = await browseVipomall(q, model);
console.log(`${((Date.now() - t) / 1000).toFixed(1)}s, ${offers.length} offers`);
for (const o of offers) console.log(` ${o.price} ${o.currency} | ${o.supplier} | ${o.model} | ${o.url}`);
process.exit(0);
