/** Turn dropped files into something the model can read. Spreadsheets and text are converted locally. */
import ExcelJS from "exceljs";
import { AppError } from "@/lib/errors";

export type InquiryFile =
  | { kind: "pdf"; name: string; base64: string }
  | { kind: "image"; name: string; mime: "image/png" | "image/jpeg" | "image/webp" | "image/gif"; base64: string }
  | { kind: "text"; name: string; text: string };

export const MAX_FILES = 5;
export const MAX_BYTES = 10 * 1024 * 1024;
export const ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.gif,.xlsx,.csv,.txt,.eml";

const IMAGE: Record<string, "image/png" | "image/jpeg" | "image/webp" | "image/gif"> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("result" in v && v.result != null) return cellText(v.result as ExcelJS.CellValue);
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("text" in v) return String(v.text);
    return "";
  }
  return String(v);
}

export async function xlsxToText(buf: ArrayBuffer | Buffer, maxRows = 400): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as ArrayBuffer);
  const parts: string[] = [];
  for (const ws of wb.worksheets) {
    const rows: string[] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (rows.length >= maxRows) return;
      const vals = (row.values as ExcelJS.CellValue[]).slice(1).map((v) => cellText(v).replace(/[\t\r\n]+/g, " ").trim());
      if (vals.some(Boolean)) rows.push(vals.join("\t"));
    });
    if (rows.length) parts.push(`Sheet "${ws.name}" (tab-separated):\n${rows.join("\n")}`);
  }
  return parts.join("\n\n");
}

export async function readInquiryFiles(files: File[]): Promise<InquiryFile[]> {
  const real = files.filter((f) => f && f.size > 0);
  if (real.length > MAX_FILES) throw new AppError("invalid", `最多 ${MAX_FILES} 个文件 / Tối đa ${MAX_FILES} tệp`);
  const out: InquiryFile[] = [];
  for (const f of real) {
    if (f.size > MAX_BYTES) throw new AppError("invalid", `${f.name} 超过 10MB / quá 10MB`);
    const ext = (f.name.split(".").pop() ?? "").toLowerCase();
    const buf = Buffer.from(await f.arrayBuffer());
    if (ext === "pdf") out.push({ kind: "pdf", name: f.name, base64: buf.toString("base64") });
    else if (IMAGE[ext]) out.push({ kind: "image", name: f.name, mime: IMAGE[ext], base64: buf.toString("base64") });
    else if (ext === "xlsx") {
      try {
        out.push({ kind: "text", name: f.name, text: await xlsxToText(buf) });
      } catch {
        throw new AppError("invalid", `无法读取 ${f.name} / Không đọc được tệp`);
      }
    } else if (["csv", "txt", "eml"].includes(ext)) out.push({ kind: "text", name: f.name, text: buf.toString("utf8").slice(0, 60000) });
    else throw new AppError("invalid", `不支持的文件类型 ${f.name}（支持 PDF、图片、xlsx、csv、txt、eml）`);
  }
  return out;
}
