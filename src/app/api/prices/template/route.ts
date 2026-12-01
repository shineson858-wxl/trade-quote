import { currentUser } from "@/lib/auth";
import { canSeePurchasePrices } from "@/lib/perm";
import { buildTemplate } from "@/lib/services/priceImport";

export async function GET() {
  const user = await currentUser();
  if (!user || !canSeePurchasePrices(user.role)) return new Response("Forbidden", { status: 403 });
  const buf = await buildTemplate();
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="price-import-template.xlsx"',
    },
  });
}
