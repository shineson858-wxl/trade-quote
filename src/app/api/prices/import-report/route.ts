import { getDb } from "@/db";
import { currentUser } from "@/lib/auth";
import { canEditPurchasePrices } from "@/lib/perm";
import { listPending } from "@/lib/services/importPending";
import { buildErrorReport } from "@/lib/services/priceImport";

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user || !canEditPurchasePrices(user.role)) return new Response("Forbidden", { status: 403 });
  const batch = new URL(req.url).searchParams.get("batch") ?? undefined;
  const rows = await listPending(await getDb(), user, batch);
  const buf = await buildErrorReport(rows);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="import-problems.xlsx"',
    },
  });
}
