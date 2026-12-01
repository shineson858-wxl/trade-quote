import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { brands, costTasks, products } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { canEditPurchasePrices } from "@/lib/perm";
import { ActionForm } from "@/components/ActionForm";
import { closeTaskAction } from "../master-actions";
import { WebPricePanel } from "@/components/WebPricePanel";
import { aiEnabled } from "@/lib/services/ai";

export default async function TasksPage() {
  await requireUser(canEditPurchasePrices);
  const db = await getDb();
  // Buyers see which product needs a cost, never the customer or the price it was quoted at.
  const rows = await db
    .select({
      id: costTasks.id,
      productId: products.id,
      sku: products.sku,
      nameZh: products.nameZh,
      nameVi: products.nameVi,
      brand: brands.name,
      createdAt: costTasks.createdAt,
    })
    .from(costTasks)
    .innerJoin(products, eq(products.id, costTasks.productId))
    .innerJoin(brands, eq(brands.id, products.brandId))
    .where(eq(costTasks.status, "open"))
    .orderBy(desc(costTasks.createdAt));
  return (
    <div className="space-y-3">
      <h1 className="text-lg font-semibold">待补录采购价 / Cần bổ sung giá mua</h1>
      <p className="text-sm text-slate-600">业务员报价时这些商品没有采购价。录入采购价后任务自动关闭。</p>
      <div className="card overflow-x-auto !p-0">
        <table className="tbl">
          <thead><tr><th>商品</th><th>品牌</th><th>日期</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.sku}<div className="text-xs text-slate-500">{r.nameZh} {r.nameVi}</div></td>
                <td>{r.brand}</td>
                <td>{r.createdAt.toISOString().slice(0, 10)}</td>
                <td className="flex flex-wrap items-start gap-2">
                  <Link className="btn-primary" href={`/prices?product=${r.productId}`}>录入采购价</Link>
                  {aiEnabled() && <WebPricePanel productId={r.productId} />}
                  <ActionForm action={closeTaskAction} submit="忽略 Bỏ qua" okText="">
                    <input type="hidden" name="id" value={r.id} />
                  </ActionForm>
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-slate-500">没有待办 / Không có việc</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
