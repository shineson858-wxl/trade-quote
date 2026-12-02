"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { auditLog } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { act } from "@/lib/action";
import { canQuote } from "@/lib/perm";
import { AppError, forbidden } from "@/lib/errors";
import { costProduct } from "@/lib/services/costing";
import { aiEnabled } from "@/lib/services/ai";
import { buildDraft, createQuoteFromDraft, lookupLinePrices, type DraftConfirm, type LookupLine } from "@/lib/services/autofill";
import { readInquiryFiles } from "@/lib/services/inquiryFiles";
import {
  decideQuote,
  getQuote,
  markOutcome,
  repriceQuote,
  reviseQuote,
  saveLines,
  submitQuote,
  type LineInput,
} from "@/lib/services/quotes";

/** Step 1: read the inquiry (text and/or files) into a draft for review. Nothing is saved. */
export async function draftFromInquiryAction(form: FormData) {
  const user = await requireUser();
  return act(async () => {
    if (!canQuote(user.role)) throw forbidden();
    const files = await readInquiryFiles(form.getAll("files").filter((f): f is File => f instanceof File));
    const text = String(form.get("inquiry") ?? "");
    if (!text.trim() && !files.length) throw new AppError("invalid", "请粘贴询价内容或上传文件 / Dán nội dung hoặc tải tệp");
    if (files.length && !aiEnabled()) throw new AppError("invalid", "识别文件需要 AI（未配置 API 密钥），请先粘贴文字 / Cần AI để đọc tệp");
    // One click does the whole job: recognise the lines, then look up traceable web prices for them.
    const db = await getDb();
    const t0 = Date.now();
    // The draft comes back first (target ≤ 15 s); prices are looked up afterwards by lookupPricesAction.
    const draft = await buildDraft(db, { text, files });
    // Timed for the "draft in ≤ 15 s" target in the monthly report.
    await db.insert(auditLog).values({
      userId: user.id,
      action: "prefill",
      entity: "quote_draft",
      detail: { ms: Date.now() - t0, lines: draft.lines.length, source: draft.source, files: files.length, notices: draft.notices.length, webError: draft.webError },
    });
    return draft;
  });
}

/** Step 2: the salesperson confirmed the draft. */
export async function createFromDraftAction(d: DraftConfirm) {
  const user = await requireUser();
  const res = await act(async () => {
    if (!canQuote(user.role)) throw forbidden();
    if (!d.customerId) throw new AppError("invalid", "请选择客户 / Chọn khách hàng");
    return createQuoteFromDraft(await getDb(), user, d);
  });
  if (res.ok) redirect(`/quotes/${res.data}`);
  return res;
}

/** Defaults for a product picked on a line. Never includes cost. */
export async function productDefaultsAction(quoteId: number, productId: number) {
  const user = await requireUser();
  return act(async () => {
    const db = await getDb();
    const { quote } = await getQuote(db, user, quoteId);
    const c = await costProduct(db, {
      productId,
      customerId: quote.customerId,
      customerType: quote.customerType,
      currency: quote.currency,
      language: quote.language,
      fx: quote.fxSnapshot.rates,
    });
    return {
      description: c.description,
      spec: c.spec,
      unit: c.unit,
      vatRate: c.vatRate,
      brandName: c.brandName,
      suggestedPrice: c.suggestedPrice,
      lastDeal: c.lastDeal,
      noCost: c.noCost,
      costExpired: c.costExpired,
      costFromWeb: c.costFromWeb,
    };
  });
}

export type HeaderInput = { incoterm: string; incotermPlace: string; paymentTerms: string; deliveryTime: string; notes: string; validUntil: string; requiredDate: string | null };

export async function saveQuoteAction(quoteId: number, lines: LineInput[], header: HeaderInput) {
  const user = await requireUser();
  const r = await act(async () => saveLines(await getDb(), user, quoteId, lines, header));
  revalidatePath(`/quotes/${quoteId}`);
  return r;
}

export async function repriceAction(quoteId: number, reset: boolean) {
  const user = await requireUser();
  const r = await act(async () => repriceQuote(await getDb(), user, quoteId, reset));
  revalidatePath(`/quotes/${quoteId}`);
  return r;
}

export async function submitAction(quoteId: number, reason: string) {
  const user = await requireUser();
  const r = await act(async () => submitQuote(await getDb(), user, quoteId, reason));
  revalidatePath(`/quotes/${quoteId}`);
  return r;
}

export async function decideAction(quoteId: number, approve: boolean, note: string) {
  const user = await requireUser();
  const r = await act(async () => decideQuote(await getDb(), user, quoteId, approve, note));
  revalidatePath(`/quotes/${quoteId}`);
  return r;
}

export async function outcomeAction(quoteId: number, won: boolean) {
  const user = await requireUser();
  const r = await act(async () => markOutcome(await getDb(), user, quoteId, won));
  revalidatePath(`/quotes/${quoteId}`);
  return r;
}

export async function reviseAction(quoteId: number) {
  const user = await requireUser();
  const r = await act(async () => (await reviseQuote(await getDb(), user, quoteId)).id);
  if (r.ok) redirect(`/quotes/${r.data}`);
  return r;
}

/** Second half of the one-click pre-fill: VipoMall / AI web prices for some draft lines. Nothing is saved. */
export async function lookupPricesAction(items: LookupLine[], opts: { skipVipomall?: boolean; skipAi?: boolean }) {
  const user = await requireUser();
  return act(async () => {
    if (!canQuote(user.role)) throw forbidden();
    const db = await getDb();
    const t0 = Date.now();
    const r = await lookupLinePrices(db, items.slice(0, 30), opts);
    await db.insert(auditLog).values({
      userId: user.id,
      action: "price_lookup",
      entity: "quote_draft",
      detail: { ms: Date.now() - t0, lines: items.length, ...opts, found: [...r.lines.values()].filter((w) => w.chosen != null).length, error: r.error },
    });
    return { lines: [...r.lines.entries()], error: r.error, searchedAt: r.searchedAt };
  });
}
