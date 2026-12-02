import { asc } from "drizzle-orm";
import { getDb } from "@/db";
import { brands } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { canEditPurchasePrices } from "@/lib/perm";
import { listPending } from "@/lib/services/importPending";
import { ActionForm } from "@/components/ActionForm";
import { dropPendingAction, fixPendingAction } from "../../master-actions";

/** "待补品牌" list: rows held back from price imports, fixed here one by one (most often: add the brand). */
export default async function PendingPage() {
  const user = await requireUser(canEditPurchasePrices);
  const db = await getDb();
  const rows = await listPending(db, user);
  const brandList = await db.select({ name: brands.name }).from(brands).orderBy(asc(brands.name));
  const batches = [...new Set(rows.map((r) => r.batch))];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">待补清单 / Danh sách cần bổ sung（{rows.length} 行）</h1>
        {rows.length > 0 && <a className="btn" href="/api/prices/import-report">下载全部问题报告 (Excel)</a>}
      </div>
      <p className="text-sm text-slate-600">
        价格表导入时这些行缺少必要信息（多数是品牌），没有入库。补齐后点“入库”；确实不要的点“放弃”。缺品牌的商品不能报价。
      </p>
      {rows.length === 0 && <div className="card text-center text-slate-500">没有待补的行 / Không có dòng cần bổ sung</div>}
      {batches.map((b) => (
        <div key={b} className="card space-y-2 !p-0">
          <div className="flex items-center justify-between border-b px-3 py-2 text-sm">
            <span className="font-medium">{b}</span>
            <a className="text-sky-700 underline" href={`/api/prices/import-report?batch=${encodeURIComponent(b)}`}>下载本批问题报告</a>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl text-xs">
              <thead>
                <tr><th>行</th><th>品名</th><th>规格</th><th>供应商</th><th>单价</th><th>问题</th><th className="min-w-[420px]">补充后入库</th></tr>
              </thead>
              <tbody>
                {rows.filter((r) => r.batch === b).map((r) => (
                  <tr key={r.id}>
                    <td>{r.rowNo}</td>
                    <td>{r.values.nameZh || r.values.nameVi || r.values.nameEn}<div className="text-slate-500">{r.values.sku}</div></td>
                    <td>{[r.values.model, r.values.spec].filter(Boolean).join(" · ")}</td>
                    <td>{r.values.supplier}</td>
                    <td>{r.values.price} {r.values.currency}</td>
                    <td className="text-red-700">{r.errors.join("；")}</td>
                    <td>
                      <ActionForm action={fixPendingAction} submit="入库 Nhập" okText="已入库">
                        <input type="hidden" name="id" value={r.id} />
                        <div className="flex flex-wrap gap-1">
                          <input name="brand" list="pending-brands" className="input w-32" placeholder="品牌 *" defaultValue={r.values.brand} />
                          <input name="model" className="input w-28" placeholder="型号" defaultValue={r.values.model} />
                          <input name="supplier" className="input w-32" placeholder="供应商" defaultValue={r.values.supplier} />
                          <input name="price" className="input w-24" placeholder="单价" defaultValue={r.values.price} />
                        </div>
                      </ActionForm>
                      <ActionForm action={dropPendingAction} submit="放弃" okText="" danger>
                        <input type="hidden" name="id" value={r.id} />
                      </ActionForm>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      <datalist id="pending-brands">{brandList.map((b) => <option key={b.name} value={b.name} />)}</datalist>
    </div>
  );
}
