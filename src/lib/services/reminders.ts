/** Counts shown as red badges in the navigation, so nobody has to remember to check. */
import { and, count, eq, sql } from "drizzle-orm";
import type { DB } from "@/db";
import { costTasks, importPending, quotes } from "@/db/schema";
import { canApprove, canEditPurchasePrices, canQuote } from "@/lib/perm";
import type { Actor } from "./quotes";

export type Badges = Partial<Record<string, number>>;

export async function navBadges(db: DB, actor: Actor): Promise<Badges> {
  const b: Badges = {};
  if (canApprove(actor.role)) {
    const [r] = await db.select({ n: count() }).from(quotes).where(eq(quotes.status, "pending_approval"));
    b["/quotes?status=pending_approval"] = r.n;
  }
  if (canQuote(actor.role)) {
    // My quotes the manager sent back, plus approvals in the last 3 days I may not have seen.
    const [r] = await db
      .select({ n: count() })
      .from(quotes)
      .where(
        and(
          eq(quotes.salesUserId, actor.id),
          sql`(${quotes.status} = 'rejected' or (${quotes.approvedAt} is not null and ${quotes.approvedAt} > now() - interval '3 days' and ${quotes.status} = 'finalized'))`,
        ),
      );
    b["/quotes"] = r.n;
  }
  if (canEditPurchasePrices(actor.role)) {
    const [t] = await db.select({ n: count() }).from(costTasks).where(eq(costTasks.status, "open"));
    const [p] = await db.select({ n: count() }).from(importPending).where(eq(importPending.status, "open"));
    b["/tasks"] = t.n;
    b["/prices/pending"] = p.n;
  }
  return b;
}
