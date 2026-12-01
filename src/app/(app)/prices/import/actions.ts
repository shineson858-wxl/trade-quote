"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { requireUser } from "@/lib/auth";
import { act } from "@/lib/action";
import { AppError, forbidden } from "@/lib/errors";
import { canEditPurchasePrices } from "@/lib/perm";
import { commitImport, parseWorkbook } from "@/lib/services/priceImport";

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
    return commitImport(await getDb(), user.id, rows);
  });
  revalidatePath("/prices");
  return r;
}
