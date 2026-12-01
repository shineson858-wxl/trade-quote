import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { exchangeRates } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { canEditFx } from "@/lib/perm";
import { formatMoney } from "@/lib/pricing";
import { fxSnapshot } from "@/lib/services/costing";
import { ActionForm, F } from "@/components/ActionForm";
import { addFxAction } from "../../master-actions";

export default async function FxPage() {
  await requireUser(canEditFx);
  const db = await getDb();
  const rows = await db.select().from(exchangeRates).orderBy(desc(exchangeRates.effectiveDate), desc(exchangeRates.id)).limit(100);
  const now = await fxSnapshot(db);
  const current = Object.entries(now.rates)
    .filter(([c]) => c !== "VND")
    .map(([c, r]) => `1 ${c} = ${formatMoney(r, "VND")} VND`)
    .join("；");
  return (
    <div className="space-y-3">
      <h1 className="text-lg font-semibold">汇率 / Tỷ giá</h1>
      <p className="text-sm text-slate-600">
        当前生效 Đang áp dụng：{current || "未设置"}。新建报价时锁定当时汇率；已有报价点“重算成本”才会换成新汇率。
      </p>
      <div className="card">
        <ActionForm action={addFxAction}>
          <div className="grid gap-2 sm:grid-cols-4">
            <F label="币种 Tiền tệ">
              <select name="currency" className="input"><option>USD</option><option>CNY</option></select>
            </F>
            <F label="1 单位 = ? VND"><input name="rateToVnd" className="input" inputMode="decimal" required /></F>
            <F label="生效日期 Ngày hiệu lực"><input type="date" name="effectiveDate" className="input" defaultValue={new Date().toISOString().slice(0, 10)} /></F>
            <F label="来源 Nguồn"><input name="source" className="input" placeholder="Vietcombank 卖出价" /></F>
          </div>
        </ActionForm>
      </div>
      <div className="card overflow-x-auto !p-0">
        <table className="tbl">
          <thead><tr><th>生效日期</th><th>币种</th><th className="text-right">VND</th><th>来源</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}><td>{r.effectiveDate}</td><td>{r.currency}</td><td className="text-right">{formatMoney(r.rateToVnd, "VND")}</td><td>{r.source}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
