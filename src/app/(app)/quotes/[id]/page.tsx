import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { requireUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { canApprove, canQuote, canSeeSales } from "@/lib/perm";
import { getQuote } from "@/lib/services/quotes";
import { productIndex } from "@/lib/services/inquiry";
import { QuoteEditor } from "./QuoteEditor";
import { aiEnabled } from "@/lib/services/ai";

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser(canSeeSales);
  const { id } = await params;
  const db = await getDb();
  let view;
  try {
    view = await getQuote(db, user, Number(id));
  } catch (e) {
    if (e instanceof AppError) notFound();
    throw e;
  }
  const products = (await productIndex(db)).map((p) => ({ id: p.productId, sku: p.sku, label: p.label, unit: p.unit }));
  const isOwner = view.quote.salesUserId === user.id || user.role === "manager";
  return (
    <QuoteEditor
      key={view.quote.id}
      view={JSON.parse(JSON.stringify(view))}
      products={products}
      canEdit={canQuote(user.role) && isOwner}
      canApprove={canApprove(user.role)}
      aiEnabled={aiEnabled()}
    />
  );
}
