"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { requireUser } from "@/lib/auth";
import { act } from "@/lib/action";
import { canQuote } from "@/lib/perm";
import { forbidden } from "@/lib/errors";
import { costProduct } from "@/lib/services/costing";
import { matchInquiry } from "@/lib/services/inquiry";
import { aiParseInquiry } from "@/lib/services/ai";
import {
  createQuote,
  decideQuote,
  getQuote,
  markOutcome,
  repriceQuote,
  reviseQuote,
  saveLines,
  submitQuote,
  type LineInput,
} from "@/lib/services/quotes";

const AUTO_MATCH = 0.6;

export async function createFromInquiryAction(_: unknown, form: FormData) {
  const user = await requireUser();
  const res = await act(async () => {
    if (!canQuote(user.role)) throw forbidden();
    const db = await getDb();
    const customerId = Number(form.get("customerId"));
    const inquiryText = String(form.get("inquiry") ?? "");
    const q = await createQuote(db, user, { customerId, inquiryText });
    if (inquiryText.trim()) {
      const parsed = await aiParseInquiry(inquiryText);
      const matched = await matchInquiry(db, inquiryText, parsed ?? undefined);
      const lines: LineInput[] = [];
      for (const m of matched) {
        const best = m.candidates[0];
        if (best && best.score >= AUTO_MATCH) {
          const c = await costProduct(db, {
            productId: best.productId,
            customerId,
            customerType: q.customerType,
            currency: q.currency,
            language: q.language,
            fx: q.fxSnapshot.rates,
          });
          lines.push({
            productId: best.productId,
            description: c.description,
            unit: c.unit,
            qty: m.qty ?? "1",
            unitPrice: c.suggestedPrice,
            vatRate: c.vatRate,
          });
        } else {
          // Unmatched: keep the customer's words; the salesperson picks or creates the product.
          lines.push({ productId: null, description: m.text, unit: m.unit ?? "", qty: m.qty ?? "1", unitPrice: null });
        }
      }
      await saveLines(db, user, q.id, lines);
    }
    return q.id;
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
      unit: c.unit,
      vatRate: c.vatRate,
      brandName: c.brandName,
      suggestedPrice: c.suggestedPrice,
      lastDeal: c.lastDeal,
      noCost: c.noCost,
      costExpired: c.costExpired,
    };
  });
}

export type HeaderInput = { incoterm: string; incotermPlace: string; paymentTerms: string; deliveryTime: string; notes: string; validUntil: string };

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
