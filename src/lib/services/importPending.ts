/** The "待补品牌 / to fix" list: import rows kept back because something (usually the brand) was missing. */
import { and, asc, eq } from "drizzle-orm";
import type { DB } from "@/db";
import { importPending } from "@/db/schema";
import { AppError, forbidden, notFound } from "@/lib/errors";
import { canEditPurchasePrices } from "@/lib/perm";
import { commitImport, validateRow } from "./priceImport";
import type { Actor } from "./quotes";

export async function listPending(db: DB, actor: Actor, batch?: string) {
  if (!canEditPurchasePrices(actor.role)) throw forbidden();
  return db
    .select()
    .from(importPending)
    .where(and(eq(importPending.status, "open"), batch ? eq(importPending.batch, batch) : undefined))
    .orderBy(asc(importPending.batch), asc(importPending.rowNo));
}

/** Save the corrected row: validated exactly like an import, then stored; the pending row is closed. */
export async function fixPending(db: DB, actor: Actor, id: number, patch: Record<string, string>) {
  if (!canEditPurchasePrices(actor.role)) throw forbidden();
  const [p] = await db.select().from(importPending).where(eq(importPending.id, id));
  if (!p || p.status !== "open") throw notFound();
  const values = { ...p.values };
  for (const [k, v] of Object.entries(patch)) if (typeof v === "string" && v.trim()) values[k] = v.trim();
  const row = validateRow(p.rowNo, values);
  if (row.errors.length) {
    await db.update(importPending).set({ values: row.values as Record<string, string>, errors: row.errors }).where(eq(importPending.id, id));
    throw new AppError("invalid", `还有问题：${row.errors.join("；")}`);
  }
  await commitImport(db, actor.id, [row]);
  await db.update(importPending).set({ status: "resolved", values: row.values as Record<string, string>, errors: [] }).where(eq(importPending.id, id));
}

export async function dropPending(db: DB, actor: Actor, id: number) {
  if (!canEditPurchasePrices(actor.role)) throw forbidden();
  await db.update(importPending).set({ status: "dropped" }).where(eq(importPending.id, id));
}
