import { getDb } from "@/db";
import { auditLog } from "@/db/schema";
import { currentUser } from "@/lib/auth";
import { canQuote } from "@/lib/perm";
import { lookupLinePrices, type LookupLine } from "@/lib/services/autofill";

/**
 * Price lookup for draft lines (VipoMall / AI web search). A plain route rather than a server action:
 * server actions run one at a time in the browser, and a long lookup must not hold up "confirm".
 */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user || !canQuote(user.role)) return Response.json({ ok: false, error: "无权限 / Không có quyền" }, { status: 403 });
  const body = (await req.json()) as { items: LookupLine[]; skipVipomall?: boolean; skipAi?: boolean };
  const db = await getDb();
  const t0 = Date.now();
  try {
    const r = await lookupLinePrices(db, (body.items ?? []).slice(0, 30), { skipVipomall: body.skipVipomall, skipAi: body.skipAi });
    await db.insert(auditLog).values({
      userId: user.id,
      action: "price_lookup",
      entity: "quote_draft",
      detail: { ms: Date.now() - t0, lines: body.items?.length ?? 0, skipVipomall: !!body.skipVipomall, skipAi: !!body.skipAi, found: [...r.lines.values()].filter((w) => w.chosen != null).length, error: r.error },
    });
    return Response.json({ ok: true, data: { lines: [...r.lines.entries()], error: r.error, searchedAt: r.searchedAt } });
  } catch (e) {
    console.error("[price lookup] failed", e);
    return Response.json({ ok: false, error: "查价失败，请稍后再试 / Tra giá thất bại" }, { status: 500 });
  }
}
