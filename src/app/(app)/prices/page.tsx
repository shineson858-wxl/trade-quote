import Link from "next/link";
import { and, asc, desc, eq, ilike, isNotNull, lt, or } from "drizzle-orm";
import { getDb } from "@/db";
import { brands, products, purchasePrices, suppliers } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { canEditPurchasePrices, canSeePurchasePrices } from "@/lib/perm";
import { formatMoney, isImported } from "@/lib/pricing";
import { ActionForm, F } from "@/components/ActionForm";
import { savePriceAction } from "../master-actions";

export default async function PricesPage({ searchParams }: { searchParams: Promise<{ q?: string; expired?: string; product?: string }> }) {
  const user = await requireUser(canSeePurchasePrices);
  const { q, expired, product } = await searchParams;
  const db = await getDb();
  const like = q ? `%${q}%` : null;
  const today = new Date().toISOString().slice(0, 10);
  const conds = [];
  if (like) conds.push(or(ilike(products.sku, like), ilike(products.nameZh, like), ilike(products.nameVi, like), ilike(brands.name, like), ilike(suppliers.name, like)));
  if (expired) conds.push(and(isNotNull(purchasePrices.validTo), lt(purchasePrices.validTo, today)));
  const rows = await db
    .select({ pp: purchasePrices, sku: products.sku, nameZh: products.nameZh, nameVi: products.nameVi, brand: brands.name, supplier: suppliers.name, country: suppliers.country })
    .from(purchasePrices)
    .innerJoin(products, eq(products.id, purchasePrices.productId))
    .innerJoin(brands, eq(brands.id, products.brandId))
    .innerJoin(suppliers, eq(suppliers.id, purchasePrices.supplierId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(products.sku), desc(purchasePrices.validFrom))
    .limit(500);
  const prodList = await db
    .select({ id: products.id, sku: products.sku, nameZh: products.nameZh, brand: brands.name })
    .from(products)
    .innerJoin(brands, eq(brands.id, products.brandId))
    .orderBy(asc(products.sku));
  const supList = await db.select().from(suppliers).orderBy(asc(suppliers.name));
  const canEdit = canEditPurchasePrices(user.role);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">采购价格表 / Bảng giá mua</h1>
        <div className="flex flex-wrap gap-2">
          <form className="flex gap-2">
            <input name="q" defaultValue={q} className="input w-48" placeholder="商品 / 品牌 / 供应商" />
            <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="expired" value="1" defaultChecked={!!expired} />已过期</label>
            <button className="btn">筛选 Lọc</button>
          </form>
          {canEdit && <Link href="/prices/import" className="btn-primary">导入 Excel / Nhập Excel</Link>}
        </div>
      </div>
      {canEdit && (
        <details className="card" open={!!product}>
          <summary className="cursor-pointer font-medium">+ 录入采购价 / Nhập giá mua</summary>
          <ActionForm action={savePriceAction} className="mt-3">
            <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
              <F label="商品 Hàng hóa *" className="sm:col-span-2">
                <select name="productId" className="input" required defaultValue={product ?? ""}>
                  <option value="" disabled>选择 Chọn</option>
                  {prodList.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.brand} · {p.nameZh}</option>)}
                </select>
              </F>
              <F label="供应商 NCC *（可输入新名称）"><input name="supplier" list="sup-list" className="input" required /></F>
              <F label="供应商国家（VN=国内，其他=进口）"><input name="supplierCountry" className="input" defaultValue="VN" /></F>
              <F label="采购单价 Đơn giá *"><input name="price" className="input" inputMode="decimal" required /></F>
              <F label="币种 Tiền tệ">
                <select name="currency" className="input"><option>VND</option><option>USD</option><option>CNY</option></select>
              </F>
              <F label="采购术语 Điều kiện">
                <select name="incoterm" className="input" defaultValue="EXW">
                  {["EXW", "FCA", "FOB", "CFR", "CIF", "CPT", "CIP", "DAP", "DDP"].map((t) => <option key={t}>{t}</option>)}
                </select>
              </F>
              <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" name="taxIncluded" />含增值税 Đã gồm VAT</label>
              <F label="有效期起 Từ ngày"><input type="date" name="validFrom" className="input" defaultValue={today} /></F>
              <F label="有效期止 Đến ngày"><input type="date" name="validTo" className="input" /></F>
              <F label="来源单据 Chứng từ（报价单号/PI/合同）" className="sm:col-span-2"><input name="sourceDoc" className="input" /></F>
              <F label="起订量 MOQ"><input name="moq" className="input" inputMode="decimal" /></F>
              <F label="供货周期（天）Thời gian cung ứng"><input name="leadTimeDays" className="input" inputMode="numeric" /></F>
              <F label="阶梯价 数量:单价; … Giá theo SL" className="sm:col-span-2"><input name="tierPrices" className="input" placeholder="100:40000; 500:38000" /></F>
            </div>
          </ActionForm>
          <datalist id="sup-list">{supList.map((s) => <option key={s.id} value={s.name}>{s.country}</option>)}</datalist>
        </details>
      )}
      <div className="card overflow-x-auto !p-0">
        <table className="tbl">
          <thead>
            <tr><th>商品 Hàng</th><th>品牌</th><th>供应商 NCC</th><th className="text-right">采购价</th><th>术语</th><th>含税</th><th>起订/周期/阶梯</th><th>有效期</th><th>来源单据</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const exp = r.pp.validTo != null && r.pp.validTo < today;
              return (
                <tr key={r.pp.id} className={exp ? "text-slate-400" : ""}>
                  <td>{r.sku}<div className="text-xs text-slate-500">{r.nameZh} {r.nameVi}</div></td>
                  <td className="whitespace-nowrap">{r.brand}</td>
                  <td className="whitespace-nowrap">
                    {r.supplier} <span className="text-xs text-slate-500">{r.country}</span>
                    {isImported(r.country) && <span className="ml-1 rounded bg-amber-50 px-1 text-xs text-amber-800">进口</span>}
                  </td>
                  <td className="text-right whitespace-nowrap">{formatMoney(r.pp.price, r.pp.currency === "VND" ? "VND" : "USD")} {r.pp.currency}</td>
                  <td>{r.pp.incoterm}</td>
                  <td>{!r.pp.taxKnown ? <span className="text-amber-700">未知</span> : r.pp.taxIncluded ? "是" : "否"}</td>
                  <td className="whitespace-nowrap">
                    {r.pp.moq ? <div className="text-xs text-slate-500">起订 {Number(r.pp.moq)}</div> : null}
                    {r.pp.leadTimeDays != null ? <div className="text-xs text-slate-500">供货 {r.pp.leadTimeDays} 天</div> : null}
                    {r.pp.tierPrices?.length ? <div className="text-xs text-slate-500">阶梯 {r.pp.tierPrices.map((t) => `${Number(t.minQty)}+:${formatMoney(t.price, r.pp.currency === "VND" ? "VND" : "USD")}`).join("; ")}</div> : null}
                  </td>
                  <td className="whitespace-nowrap">{r.pp.validFrom} ~ {r.pp.validTo ?? "长期"}{exp && <span className="ml-1 text-xs text-red-600">已过期</span>}</td>
                  <td>
                    {r.pp.sourceType === "web" && <span className="mr-1 rounded bg-orange-100 px-1 text-xs text-orange-800">AI 网络参考价</span>}
                    {r.pp.sourceType === "vipomall" && <span className="mr-1 rounded bg-violet-100 px-1 text-xs text-violet-800">VipoMall</span>}
                    {r.pp.sourceType === "ai_doc" && <span className="mr-1 rounded bg-sky-100 px-1 text-xs text-sky-800">AI 识别</span>}
                    {r.pp.sourceDoc}
                    {r.pp.sourceUrl && (
                      <div className="text-xs">
                        <a className="break-all text-sky-700 underline" href={r.pp.sourceUrl} target="_blank" rel="noreferrer noopener">{r.pp.sourceUrl}</a>
                        {r.pp.retrievedAt && <span className="ml-1 text-slate-500">查询于 {r.pp.retrievedAt.toISOString().slice(0, 10)}</span>}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={8} className="py-6 text-center text-slate-500">无记录 / Không có dữ liệu</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
