"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { requireUser } from "@/lib/auth";
import { act } from "@/lib/action";
import { AppError, forbidden } from "@/lib/errors";
import { canEditPurchasePrices } from "@/lib/perm";
import { commitImport, parseWorkbook, rowsFromSupplierQuote, validateRow } from "@/lib/services/priceImport";
import { aiEnabled, aiExtractSupplierQuote } from "@/lib/services/ai";
import { readInquiryFiles } from "@/lib/services/inquiryFiles";

async function readFile(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) throw new AppError("invalid", "请选择 Excel 文件 / Chọn tệp Excel");
  if (!/\.xlsx$/i.test(file.name)) throw new AppError("invalid", "只支持 .xlsx（旧 .xls 请先另存为 .xlsx）/ Chỉ hỗ trợ .xlsx");
  try {
    return await parseWorkbook(await file.arrayBuffer());
  } catch {
    throw new AppError("invalid", "无法读取该文件 / Không đọc được tệp");
  }
}

export async function previewImportAction(form: FormData) {
  const user = await requireUser();
  return act(async () => {
    if (!canEditPurchasePrices(user.role)) throw forbidden();
    return readFile(form);
  });
}

/** Re-parses the same file on the server instead of trusting rows sent back from the browser. */
export async function commitImportAction(form: FormData) {
  const user = await requireUser();
  const r = await act(async () => {
    if (!canEditPurchasePrices(user.role)) throw forbidden();
    const { rows } = await readFile(form);
    const file = form.get("file") as File;
    // Rows that cannot be stored yet (e.g. no brand) go to the "待补品牌" list instead of being dropped.
    const batch = `${file.name} · ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
    return { ...(await commitImport(await getDb(), user.id, rows, "excel", batch)), batch };
  });
  revalidatePath("/prices");
  return r;
}

/** Button-triggered: AI pre-fills purchase-price rows from a supplier quotation. Nothing is saved here. */
export async function aiReadSupplierQuoteAction(form: FormData) {
  const user = await requireUser();
  return act(async () => {
    if (!canEditPurchasePrices(user.role)) throw forbidden();
    if (!aiEnabled()) throw new AppError("invalid", "未配置 AI 密钥 / Chưa cấu hình AI");
    const files = await readInquiryFiles(form.getAll("files").filter((f): f is File => f instanceof File));
    if (!files.length) throw new AppError("invalid", "请选择供应商报价单文件 / Chọn tệp báo giá NCC");
    let q;
    try {
      q = await aiExtractSupplierQuote(files);
    } catch (e) {
      throw new AppError("ai_failed", `AI 识别失败：${(e as Error).message}。请稍后再试，或改用 Excel 导入、手工录入。`);
    }
    if (!q) throw new AppError("ai_failed", "AI 没有返回可用的识别结果（可能被拒绝或文件看不清），请改用 Excel 导入或手工录入 / AI không đọc được tệp");
    return { rows: rowsFromSupplierQuote(q, files.map((f) => f.name).join(", ")), notes: q.notes };
  });
}

/** The buyer reviewed (and possibly edited) the AI rows. Every row is validated again on the server. */
export async function commitReviewedRowsAction(rows: { rowNo: number; values: Record<string, string> }[]) {
  const user = await requireUser();
  const r = await act(async () => {
    if (!canEditPurchasePrices(user.role)) throw forbidden();
    const checked = rows.map((x) => validateRow(x.rowNo, { ...x.values }));
    const bad = checked.filter((x) => x.errors.length);
    if (bad.length) throw new AppError("invalid", `还有 ${bad.length} 行有错误，请修改或删除后再导入`, bad.map((b) => `第 ${b.rowNo} 行：${b.errors.join("；")}`));
    return commitImport(await getDb(), user.id, checked, "ai_doc");
  });
  revalidatePath("/prices");
  return r;
}
