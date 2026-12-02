import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { categories, importCostProfiles, pricingRules } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { canEditPricingRules } from "@/lib/perm";
import { CUSTOMER_TYPE_LABEL } from "@/lib/labels";
import { ActionForm, F } from "@/components/ActionForm";
import { aiImportCostsAction, deleteProfileAction, deleteRuleAction, saveProfileAction, saveRuleAction, verifyProfileAction } from "../../master-actions";
import { aiEnabled } from "@/lib/services/ai";

export default async function RulesPage() {
  const user = await requireUser((r) => canEditPricingRules(r) || r === "finance");
  const canEdit = canEditPricingRules(user.role);
  const db = await getDb();
  const cats = await db.select().from(categories).orderBy(asc(categories.code));
  const rules = await db
    .select({ r: pricingRules, cat: categories.nameZh })
    .from(pricingRules)
    .leftJoin(categories, eq(categories.id, pricingRules.categoryId))
    .orderBy(asc(pricingRules.customerType), asc(categories.code));
  const profiles = await db
    .select({ p: importCostProfiles, cat: categories.nameZh })
    .from(importCostProfiles)
    .leftJoin(categories, eq(categories.id, importCostProfiles.categoryId))
    .orderBy(asc(importCostProfiles.id));
  const pct = (v: string) => `${Number(v)}%`;

  return (
    <div className="space-y-4">
      <div className="rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900">
        当前数值为示例占位，请负责人按公司实际加价率、最低毛利率和进口费用修改。/ Số liệu hiện tại là mẫu.
      </div>

      <section className="space-y-2">
        <h1 className="text-lg font-semibold">加价率与最低毛利率 / Tỷ lệ lãi</h1>
        <p className="text-sm text-slate-600">建议售价 = 到岸成本 ×（1 + 加价率）。毛利率 =（售价 − 成本）÷ 售价，低于最低毛利率的行需负责人审批。类别留空 = 该客户类型的默认规则。</p>
        <div className="card overflow-x-auto !p-0">
          <table className="tbl">
            <thead><tr><th>客户类型</th><th>类别</th><th className="text-right">加价率</th><th className="text-right">最低毛利率</th>{canEdit && <th></th>}</tr></thead>
            <tbody>
              {rules.map(({ r, cat }) => (
                <tr key={r.id}>
                  <td>{CUSTOMER_TYPE_LABEL[r.customerType]}</td>
                  <td>{cat ?? "默认 Mặc định"}</td>
                  <td className="text-right">{pct(r.markupPct)}</td>
                  <td className="text-right">{pct(r.minMarginPct)}</td>
                  {canEdit && (
                    <td>
                      <ActionForm action={deleteRuleAction} submit="删除" okText="" danger>
                        <input type="hidden" name="id" value={r.id} />
                      </ActionForm>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canEdit && (
          <div className="card">
            <ActionForm action={saveRuleAction}>
              <div className="grid gap-2 sm:grid-cols-4">
                <F label="客户类型">
                  <select name="customerType" className="input">
                    {Object.entries(CUSTOMER_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </F>
                <F label="类别（空=默认）">
                  <select name="categoryId" className="input">
                    <option value="">默认 Mặc định</option>
                    {cats.map((c) => <option key={c.id} value={c.id}>{c.nameZh}</option>)}
                  </select>
                </F>
                <F label="加价率 %"><input name="markupPct" className="input" inputMode="decimal" required /></F>
                <F label="最低毛利率 %"><input name="minMarginPct" className="input" inputMode="decimal" required /></F>
              </div>
            </ActionForm>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">进口费用 / Chi phí nhập khẩu</h2>
        <p className="text-sm text-slate-600">
          供应商国家不是 VN 时，成本自动加上：运费（货值 %）、保险（货值+运费的 %）、关税（CIF 的 %，商品自带关税优先）、进口增值税（CIF+关税的 %，可选是否计入成本）、清关报关（CIF %）、国内送货（CIF %）、其他（CIF %）。
          按采购术语自动跳过已含的费用：CIF 不再加运费保险，DAP 不加送货，DDP 不加任何进口费用。匹配顺序：类别+来源国 → 类别 → 来源国 → 默认。
        </p>
        <div className="card overflow-x-auto !p-0">
          <table className="tbl">
            <thead>
              <tr><th>名称</th><th>类别</th><th>来源国</th><th>运费</th><th>保险</th><th>关税</th><th>进口VAT</th><th>VAT计入</th><th>清关</th><th>送货</th><th>其他</th>{canEdit && <th></th>}</tr>
            </thead>
            <tbody>
              {profiles.map(({ p, cat }) => (
                <tr key={p.id}>
                  <td>
                    {p.status === "draft" && <span className="mr-1 rounded bg-amber-100 px-1 text-xs text-amber-800">待核实，暂不生效</span>}
                    {p.name}
                    {p.sourceUrl && (
                      <details className="text-xs">
                        <summary className="cursor-pointer text-sky-700">来源 Nguồn</summary>
                        {p.sourceUrl.split("\n").map((u) => <div key={u}><a className="break-all underline" href={u} target="_blank" rel="noreferrer noopener">{u}</a></div>)}
                        <div className="whitespace-pre-wrap text-slate-600">{p.sourceNote}</div>
                      </details>
                    )}
                    {p.status === "draft" && canEdit && (
                      <ActionForm action={verifyProfileAction} submit="已核对来源，生效 / Xác nhận" okText="">
                        <input type="hidden" name="id" value={p.id} />
                      </ActionForm>
                    )}
                  </td>
                  <td>{cat ?? "全部"}</td><td>{p.originCountry || "全部"}</td>
                  <td>{pct(p.freightPct)}</td><td>{pct(p.insurancePct)}</td><td>{pct(p.dutyPct)}</td><td>{pct(p.importVatPct)}</td>
                  <td>{p.importVatInCost ? "是" : "否"}</td><td>{pct(p.clearancePct)}</td><td>{pct(p.localDeliveryPct)}</td><td>{pct(p.otherPct)}</td>
                  {canEdit && (
                    <td>
                      <ActionForm action={deleteProfileAction} submit="删除" okText="" danger>
                        <input type="hidden" name="id" value={p.id} />
                      </ActionForm>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canEdit && aiEnabled() && (
          <div className="card space-y-2">
            <h3 className="font-medium">AI 查询进口费用标准 / AI tra cứu chi phí nhập khẩu</h3>
            <p className="text-xs text-slate-500">AI 从海关和专业网站查关税、进口增值税、运费等，结果带来源链接，保存为“待核实”草稿；负责人核对来源后点“生效”才会用于成本计算。只发送类别 / HS 编码 / 原产国，不发送任何价格。</p>
            <ActionForm action={aiImportCostsAction} submit="AI 查询 / Tra cứu" okText="已保存为待核实草稿，请核对来源后生效">
              <div className="grid gap-2 sm:grid-cols-4">
                <F label="类别">
                  <select name="categoryId" className="input">
                    <option value="">全部</option>
                    {cats.map((c) => <option key={c.id} value={c.id}>{c.nameZh}</option>)}
                  </select>
                </F>
                <F label="原产国"><input name="originCountry" className="input" defaultValue="CN" /></F>
                <F label="HS 编码（可选）"><input name="hsCode" className="input" /></F>
                <F label="货物说明（可选）"><input name="description" className="input" placeholder="PLC, máy tính công nghiệp…" /></F>
              </div>
            </ActionForm>
          </div>
        )}
        {canEdit && (
          <div className="card">
            <ActionForm action={saveProfileAction}>
              <div className="grid gap-2 sm:grid-cols-4 lg:grid-cols-6">
                <F label="名称"><input name="name" className="input" required /></F>
                <F label="类别（空=全部）">
                  <select name="categoryId" className="input">
                    <option value="">全部</option>
                    {cats.map((c) => <option key={c.id} value={c.id}>{c.nameZh}</option>)}
                  </select>
                </F>
                <F label="来源国（空=全部）"><input name="originCountry" className="input" placeholder="CN" /></F>
                <F label="运费 %"><input name="freightPct" className="input" defaultValue="0" /></F>
                <F label="保险 %"><input name="insurancePct" className="input" defaultValue="0" /></F>
                <F label="关税 %"><input name="dutyPct" className="input" defaultValue="0" /></F>
                <F label="进口增值税 %"><input name="importVatPct" className="input" defaultValue="10" /></F>
                <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" name="importVatInCost" defaultChecked />进口VAT计入成本</label>
                <F label="清关报关 %"><input name="clearancePct" className="input" defaultValue="0" /></F>
                <F label="国内送货 %"><input name="localDeliveryPct" className="input" defaultValue="0" /></F>
                <F label="其他 %"><input name="otherPct" className="input" defaultValue="0" /></F>
              </div>
            </ActionForm>
          </div>
        )}
      </section>
    </div>
  );
}
