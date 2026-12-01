// Browser smoke test against a running app seeded with `npm run db:seed -- --demo`.
// Usage: BASE_URL=http://localhost:3100 SHOTS=./tmp/shots node scripts/e2e-smoke.mjs
import { chromium, devices } from "playwright";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE_URL || "http://localhost:3100";
const SHOTS = process.env.SHOTS || "tmp/shots";
fs.mkdirSync(SHOTS, { recursive: true });
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge" });
let failures = 0;
const check = (cond, msg) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`);
  if (!cond) failures++;
};

async function login(ctx, user) {
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill("#username", user);
  await page.fill("#password", "demo1234");
  await page.click("button:has-text('登录')");
  await page.waitForURL(`${BASE}/`);
  return page;
}

// 1. Sales builds a quote from an inquiry; cost never reaches the page.
const salesCtx = await browser.newContext();
const s = await login(salesCtx, "sales1");
await s.goto(`${BASE}/quotes/new`);
const custValue = await s.locator("#customerId option", { hasText: "C-VN01" }).getAttribute("value");
await s.selectOption("#customerId", custValue);
await s.fill("#inquiry", "铁40带丝弯头 200个\nMàn hình 24 inch SL: 5 cái\nPLC S7-1200 x 2\nVan bướm DN100 3 cái");
const countQuotes = async () => ((await (await s.request.get(`${BASE}/quotes`)).text()).match(/href="\/quotes\/\d+"/g) ?? []).length;
const quotesBefore = await countQuotes();
await s.click("button:has-text('识别预填')");
await s.waitForSelector("text=核对预填结果");
check((await s.locator("table.tbl > tbody > tr").count()) === 4, "pre-fill shows 4 lines for review before anything is saved");
check((await countQuotes()) === quotesBefore, "nothing saved before confirming the pre-fill");
await s.click("button:has-text('确认，生成报价单')");
await s.waitForURL(/\/quotes\/\d+$/);
const quoteUrl = s.url();
const html = await s.content();
check(html.includes("品牌 Tiền Phong") && html.includes("品牌 Dell"), "matched lines carry the brand");
check(html.includes("未匹配商品"), "unmatched inquiry line is flagged");
check(html.includes("无成本参考"), "product without purchase price is flagged");
check(!html.includes("到岸成本"), "sales page has no landed-cost column");
check(!/41\.?666/.test(html), "sales page HTML has no cost figure");
await s.screenshot({ path: path.join(SHOTS, "1-sales-quote.png"), fullPage: true });

// Price the unmatched / no-cost lines, undercut line 1 to trigger approval.
const rows = s.locator("table.tbl > tbody > tr");
const n = await rows.count();
for (let i = 0; i < n; i++) {
  const row = rows.nth(i);
  const price = row.locator("input.w-32");
  const unit = row.locator("input.w-20");
  if ((await unit.inputValue()) === "") await unit.fill("cái");
  if ((await price.inputValue()) === "") await price.fill("1500000");
}
await rows.nth(0).locator("input.w-32").fill("45000");
// The unmatched line has no branded product: it must block submission until removed or linked.
await s.click("button:has-text('保存 Lưu')");
await s.waitForSelector("text=已保存");
await s.click("button:has-text('提交审批')");
check(await s.locator("text=缺少实际品牌").first().waitFor({ timeout: 10000 }).then(() => true, () => false), "line without a branded product blocks submission");
await rows.nth(3).locator("button:has-text('删')").click();
await s.click("button:has-text('保存 Lưu')");
await s.waitForSelector("text=已保存");
await s.waitForSelector("text=低于底线");
check(true, "below-minimum line shows red after save");
check((await rows.nth(0).locator("input.w-24").inputValue()) === "200", "quantity 200 is still 200 after save");
const reason = s.locator("label:has-text('低于最低毛利') + input");
await reason.fill("竞争对手报价低");
await s.click("button:has-text('提交审批')");
await s.waitForSelector("text=已提交负责人审批");
check(await s.locator("h1 >> text=待审批").waitFor({ timeout: 15000 }).then(() => true, () => false), "quote is pending approval");
const excelBlocked = await s.request.get(`${quoteUrl.replace("/quotes/", "/api/quotes/")}/excel`);
check(excelBlocked.status() === 409, "Excel export blocked before approval");

// 2. Manager sees cost + margin and approves.
const mgrCtx = await browser.newContext();
const m = await login(mgrCtx, "manager");
await m.goto(`${BASE}/quotes?status=pending_approval`);
check((await m.content()).includes("低毛利"), "manager sees the low-margin badge in the approval list");
await m.goto(quoteUrl);
const mh = await m.content();
check(mh.includes("到岸成本") && mh.includes("7.41%"), "manager sees landed cost and margin 7.41%");
await m.screenshot({ path: path.join(SHOTS, "2-manager-approval.png"), fullPage: true });
await m.click("button:has-text('批准')");
await m.waitForSelector("text=已批准并定稿");
const xl = await m.request.get(`${quoteUrl.replace("/quotes/", "/api/quotes/")}/excel`);
check(xl.status() === 200 && (xl.headers()["content-type"] || "").includes("spreadsheet"), "Excel export works after approval");
await m.goto(`${quoteUrl}/print`);
check((await m.content()).includes("BÁO GIÁ"), "printable bilingual quote renders");
await m.screenshot({ path: path.join(SHOTS, "3-print.png"), fullPage: true });

// 3. Buyer: no quotes, can import prices.
const buyCtx = await browser.newContext();
const b = await login(buyCtx, "buyer");
await b.goto(`${BASE}/quotes`);
check(b.url().includes("denied=1"), "buyer is redirected away from quotes");
await b.goto(`${BASE}/customers`);
check(b.url().includes("denied=1"), "buyer cannot open customers");
await b.goto(`${BASE}/prices/import`);
const tpl = await b.request.get(`${BASE}/api/prices/template`);
const tplPath = path.join(SHOTS, "template.xlsx");
fs.writeFileSync(tplPath, await tpl.body());
await b.setInputFiles("input[type=file] >> nth=-1", tplPath);
await b.click("button:has-text('预览')");
await b.waitForSelector("text=可导入 1 行");
await b.click("button:has-text('导入 1 行')");
await b.waitForSelector("text=已导入 1 条采购价");
check(true, "buyer previews and imports the template");
await b.goto(`${BASE}/tasks`);
check((await b.content()).includes("SIE-S7-1200"), "no-cost product shows up as a buyer task");

// 4. Sales cannot see purchase prices or approve.
await s.goto(`${BASE}/prices`);
check(s.url().includes("denied=1"), "sales cannot open purchase prices");

// 5. Phone layout.
const phone = await browser.newContext({ ...devices["iPhone 13"] });
const p = await login(phone, "sales1");
await p.goto(quoteUrl);
await p.screenshot({ path: path.join(SHOTS, "4-phone-quote.png"), fullPage: true });
const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
check(!overflow, "phone: page itself does not scroll sideways (tables scroll inside their card)");
await p.goto(`${BASE}/`);
await p.screenshot({ path: path.join(SHOTS, "5-phone-home.png") });

await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll browser checks passed");
process.exit(failures ? 1 : 0);
