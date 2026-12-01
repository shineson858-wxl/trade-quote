import Link from "next/link";
import { asc, eq, ilike, or } from "drizzle-orm";
import { getDb } from "@/db";
import { brands, categories, products } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { canEditPurchasePrices } from "@/lib/perm";
import { ActionForm, F } from "@/components/ActionForm";
import { saveProductAction } from "../master-actions";

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ q?: string; edit?: string }> }) {
  const user = await requireUser();
  const { q, edit } = await searchParams;
  const db = await getDb();
  const like = q ? `%${q}%` : null;
  const rows = await db
    .select({ p: products, brand: brands.name, cat: categories.nameZh })
    .from(products)
    .innerJoin(brands, eq(brands.id, products.brandId))
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(like ? or(ilike(products.sku, like), ilike(products.nameZh, like), ilike(products.nameVi, like), ilike(products.nameEn, like), ilike(products.model, like), ilike(brands.name, like)) : undefined)
    .orderBy(asc(brands.name), asc(products.sku))
    .limit(500);
  const cats = await db.select().from(categories).orderBy(asc(categories.code));
  const brandList = await db.select().from(brands).orderBy(asc(brands.name));
  const canEdit = canEditPurchasePrices(user.role);
  const editing = edit ? rows.find((r) => r.p.id === Number(edit)) ?? null : null;
  const e = editing?.p;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">商品档案 / Danh mục hàng hóa</h1>
        <form className="flex gap-2">
          <input name="q" defaultValue={q} className="input w-56" placeholder="SKU / 品名 / 品牌 / model" />
          <button className="btn">搜索 Tìm</button>
        </form>
      </div>
      {canEdit && (
        <details className="card" open={!!editing}>
          <summary className="cursor-pointer font-medium">{editing ? `编辑 Sửa ${e!.sku}` : "+ 新增商品 / Thêm hàng hóa"}</summary>
          <ActionForm action={saveProductAction} className="mt-3" resetOnSuccess={!editing}>
            {e && <input type="hidden" name="id" value={e.id} />}
            <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
              <F label="SKU *"><input name="sku" className="input" required defaultValue={e?.sku} /></F>
              <F label="品牌 Thương hiệu *（实际品牌）">
                <input name="brand" list="brand-list" className="input" required defaultValue={editing?.brand} />
              </F>
              <F label="型号 Model"><input name="model" className="input" defaultValue={e?.model} /></F>
              <F label="类别 Nhóm">
                <select name="categoryId" className="input" defaultValue={e?.categoryId ?? ""}>
                  <option value="">—</option>
                  {cats.map((c) => <option key={c.id} value={c.id}>{c.nameZh} {c.nameVi}</option>)}
                </select>
              </F>
              <F label="中文品名"><input name="nameZh" className="input" defaultValue={e?.nameZh} /></F>
              <F label="Tên hàng (VI)"><input name="nameVi" className="input" defaultValue={e?.nameVi} /></F>
              <F label="Name (EN)"><input name="nameEn" className="input" defaultValue={e?.nameEn} /></F>
              <F label="规格 Quy cách"><input name="spec" className="input" defaultValue={e?.spec} /></F>
              <F label="单位 ĐVT"><input name="unit" className="input" defaultValue={e?.unit ?? "cái"} /></F>
              <F label="增值税率 VAT %">
                <select name="vatRate" className="input" defaultValue={e ? String(Number(e.vatRate)) : "10"}>
                  {["0", "5", "8", "10"].map((v) => <option key={v}>{v}</option>)}
                </select>
              </F>
              <F label="HS 编码 Mã HS"><input name="hsCode" className="input" defaultValue={e?.hsCode} /></F>
              <F label="进口关税 % Thuế NK（空=按进口费用规则）"><input name="importDutyPct" className="input" defaultValue={e?.importDutyPct ?? ""} /></F>
              <F label="客户常用叫法（用 | 分隔）Tên gọi khác" className="sm:col-span-3 lg:col-span-4">
                <input name="aliases" className="input" defaultValue={e?.aliases} placeholder="铁40带丝弯头|cút ren 40" />
              </F>
            </div>
          </ActionForm>
          {editing && <Link href="/products" className="mt-2 inline-block text-sm text-sky-700">取消编辑</Link>}
          <datalist id="brand-list">{brandList.map((b) => <option key={b.id} value={b.name} />)}</datalist>
        </details>
      )}
      <div className="card overflow-x-auto !p-0">
        <table className="tbl">
          <thead>
            <tr>
              <th>SKU</th><th>品牌 Thương hiệu</th><th>品名 Tên hàng</th><th>型号/规格</th><th>类别</th><th>单位</th><th>VAT</th><th>HS / 关税</th>{canEdit && <th></th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ p, brand, cat }) => (
              <tr key={p.id}>
                <td className="whitespace-nowrap">{p.sku}</td>
                <td className="whitespace-nowrap font-medium">{brand}</td>
                <td>{p.nameZh}<div className="text-xs text-slate-500">{p.nameVi}{p.nameEn ? ` · ${p.nameEn}` : ""}</div></td>
                <td>{[p.model, p.spec].filter(Boolean).join(" · ")}</td>
                <td className="whitespace-nowrap">{cat ?? "—"}</td>
                <td>{p.unit}</td>
                <td>{Number(p.vatRate)}%</td>
                <td className="whitespace-nowrap">{p.hsCode || "—"}{p.importDutyPct != null ? ` / ${Number(p.importDutyPct)}%` : ""}</td>
                {canEdit && <td><Link className="text-sky-700" href={`/products?edit=${p.id}${q ? `&q=${encodeURIComponent(q)}` : ""}`}>编辑</Link></td>}
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={9} className="py-6 text-center text-slate-500">无商品 / Không có hàng</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
