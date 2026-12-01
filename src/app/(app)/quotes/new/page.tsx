import { asc } from "drizzle-orm";
import { getDb } from "@/db";
import { customers } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { canQuote } from "@/lib/perm";
import { aiEnabled } from "@/lib/services/ai";
import { productIndex } from "@/lib/services/inquiry";
import { ACCEPT } from "@/lib/services/inquiryFiles";
import { NewQuoteForm } from "./NewQuoteForm";

export default async function NewQuotePage() {
  await requireUser(canQuote);
  const db = await getDb();
  const rows = await db
    .select({ id: customers.id, code: customers.code, name: customers.name, type: customers.type })
    .from(customers)
    .orderBy(asc(customers.name));
  const products = (await productIndex(db)).map((p) => ({ id: p.productId, label: `${p.sku} · ${p.label}` }));
  return (
    <div className="mx-auto max-w-4xl space-y-3">
      <h1 className="text-lg font-semibold">新建报价 / Tạo báo giá</h1>
      <NewQuoteForm customers={rows} products={products} aiEnabled={aiEnabled()} accept={ACCEPT} />
    </div>
  );
}
