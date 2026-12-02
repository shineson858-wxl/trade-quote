/**
 * Week-2 AI test (development plan §4): run the one-click pre-fill on a folder of real inquiries and write an Excel
 * workbook to score by hand. Uses the configured AI provider and the current price database.
 *
 *   npx tsx --env-file=.env.local scripts/ai-eval.ts <folder-with-inquiries> [--web] [--out tmp/ai-eval.xlsx]
 *
 * Each file (.txt .eml .csv .xlsx .pdf .png .jpg .webp) is one inquiry. A sibling "<name>.expected.txt" with one
 * expected product per line is optional; when present the sheet pre-fills a "预期行数" column.
 * Sheet 1 "逐行": one row per extracted line with columns for the reviewer to mark 正确/错误.
 * Sheet 2 "汇总": per file seconds, lines, provider, notices; median and share of drafts within 15 s.
 */
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { getDb } from "../src/db";
import { aiProvider } from "../src/lib/services/ai";
import { buildDraft } from "../src/lib/services/autofill";
import type { InquiryFile } from "../src/lib/services/inquiryFiles";
import { xlsxToText } from "../src/lib/services/inquiryFiles";

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--"));
const web = args.includes("--web");
const out = args[args.indexOf("--out") + 1] && args.includes("--out") ? args[args.indexOf("--out") + 1] : "tmp/ai-eval.xlsx";
if (!dir || !fs.existsSync(dir)) {
  console.error("Usage: npx tsx --env-file=.env.local scripts/ai-eval.ts <folder> [--web] [--out file.xlsx]");
  process.exit(1);
}
const IMAGE: Record<string, "image/png" | "image/jpeg" | "image/webp"> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

async function load(file: string): Promise<{ text: string; files: InquiryFile[] }> {
  const ext = path.extname(file).slice(1).toLowerCase();
  const buf = fs.readFileSync(file);
  const name = path.basename(file);
  if (["txt", "eml", "csv"].includes(ext)) return { text: buf.toString("utf8"), files: [] };
  if (ext === "xlsx") return { text: "", files: [{ kind: "text", name, text: await xlsxToText(buf) }] };
  if (ext === "pdf") return { text: "", files: [{ kind: "pdf", name, base64: buf.toString("base64") }] };
  if (IMAGE[ext]) return { text: "", files: [{ kind: "image", name, mime: IMAGE[ext], base64: buf.toString("base64") }] };
  throw new Error(`unsupported ${name}`);
}

const db = await getDb();
const files = fs.readdirSync(dir).filter((f) => !f.includes(".expected.") && /\.(txt|eml|csv|xlsx|pdf|png|jpe?g|webp)$/i.test(f)).sort();
const wb = new ExcelJS.Workbook();
const detail = wb.addWorksheet("逐行");
detail.addRow(["文件", "行", "询价原文(AI 提取)", "品牌", "型号", "规格", "数量", "单位", "匹配商品", "匹配方式", "网络价", "未填价原因", "人工判定：品名型号正确? (Y/N)", "人工判定：数量单位正确? (Y/N)"]).font = { bold: true };
const summary = wb.addWorksheet("汇总");
summary.addRow(["文件", "秒", "提取行数", "预期行数", "来源", "提示", "联网查价错误"]).font = { bold: true };
const times: number[] = [];
console.log(`provider: ${aiProvider() ?? "none"}, ${files.length} file(s), web=${web}`);
for (const f of files) {
  const full = path.join(dir, f);
  const expectedFile = full.replace(/\.[^.]+$/, ".expected.txt");
  const expected = fs.existsSync(expectedFile) ? fs.readFileSync(expectedFile, "utf8").split(/\r?\n/).filter((l) => l.trim()).length : null;
  try {
    const input = await load(full);
    const t0 = Date.now();
    const d = await buildDraft(db, input, undefined, { web });
    const s = (Date.now() - t0) / 1000;
    times.push(s);
    d.lines.forEach((l, i) => {
      const o = l.web && l.web.chosen != null ? l.web.offers[l.web.chosen] : null;
      detail.addRow([f, i + 1, l.item, l.brand, l.model, l.spec, l.qty, l.unit, l.candidates.find((c) => c.productId === l.productId)?.label ?? "", l.matchedBy ?? "", o ? `${o.price} ${o.currency} · ${o.supplier} · ${o.url}` : "", l.web?.reason ?? ""]);
    });
    summary.addRow([f, s, d.lines.length, expected, d.source, d.notices.join("；"), d.webError ?? ""]);
    console.log(`${f}: ${s.toFixed(1)} s, ${d.lines.length} line(s)${d.notices.length ? `, notices: ${d.notices.join("; ")}` : ""}`);
  } catch (e) {
    summary.addRow([f, null, null, expected, "error", String(e), ""]);
    console.log(`${f}: ERROR ${e}`);
  }
}
const sorted = [...times].sort((a, b) => a - b);
const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
summary.addRow([]);
summary.addRow(["中位数(秒)", median]);
summary.addRow(["≤15 秒占比", times.length ? `${Math.round((100 * times.filter((t) => t <= 15).length) / times.length)}%` : "—"]);
summary.addRow(["AI 提供方", aiProvider() ?? "none"]);
fs.mkdirSync(path.dirname(out), { recursive: true });
await wb.xlsx.writeFile(out);
console.log(`\nmedian ${median ?? "-"} s; written ${out}`);
process.exit(0);
