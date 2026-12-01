import { asc } from "drizzle-orm";
import { getDb } from "@/db";
import { customers } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { canQuote } from "@/lib/perm";
import { NewQuoteForm } from "./NewQuoteForm";

export default async function NewQuotePage() {
  await requireUser(canQuote);
  const db = await getDb();
  const rows = await db
    .select({ id: customers.id, code: customers.code, name: customers.name, type: customers.type })
    .from(customers)
    .orderBy(asc(customers.name));
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <h1 className="text-lg font-semibold">新建报价 / Tạo báo giá</h1>
      <NewQuoteForm customers={rows} aiEnabled={!!process.env.ANTHROPIC_API_KEY} />
    </div>
  );
}
