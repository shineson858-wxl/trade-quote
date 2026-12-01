import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { requireUser } from "@/lib/auth";
import { canSeeAllQuotes } from "@/lib/perm";

type Row = { sales: string; quotes: number; sent: number; won: number; below: number; margin: string | null; median_minutes: string | null };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  await requireUser(canSeeAllQuotes);
  const { month } = await searchParams;
  const m = /^\d{4}-\d{2}$/.test(month ?? "") ? month! : new Date().toISOString().slice(0, 7);
  const db = await getDb();
  const res = await db.execute(sql`
    with q as (
      select q.*, u.name as sales_name from quotes q join users u on u.id = q.sales_user_id
      where to_char(q.created_at, 'YYYY-MM') = ${m}
    ), lines as (
      select ql.quote_id, sum(ql.qty * ql.unit_price) as revenue, sum(ql.qty * ql.unit_cost) as cost,
             bool_and(ql.unit_cost is not null) as all_cost, bool_or(ql.below_min) as below
      from quote_lines ql join q on q.id = ql.quote_id group by ql.quote_id
    )
    select q.sales_name as sales,
      count(*)::int as quotes,
      count(*) filter (where q.status in ('finalized','won','lost'))::int as sent,
      count(*) filter (where q.status = 'won')::int as won,
      count(*) filter (where l.below and q.status in ('finalized','won','lost','pending_approval'))::int as below,
      round(100 * sum(l.revenue - l.cost) filter (where q.status = 'won' and l.all_cost)
        / nullif(sum(l.revenue) filter (where q.status = 'won' and l.all_cost), 0), 2)::text as margin,
      round((percentile_cont(0.5) within group (order by extract(epoch from (q.finalized_at - q.created_at)) / 60))::numeric, 1)::text as median_minutes
    from q left join lines l on l.quote_id = q.id
    group by q.sales_name order by q.sales_name
  `);
  const rows = (res as unknown as { rows: Row[] }).rows;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">月度报表 / Báo cáo tháng</h1>
        <form className="flex gap-2">
          <input type="month" name="month" defaultValue={m} className="input" />
          <button className="btn">查看</button>
        </form>
      </div>
      <p className="text-sm text-slate-600">平均毛利率按已成交且有成本的报价计算；报价耗时 = 创建到定稿的中位数（分钟）。</p>
      <div className="card overflow-x-auto !p-0">
        <table className="tbl">
          <thead>
            <tr><th>业务员</th><th className="text-right">报价数</th><th className="text-right">已发出</th><th className="text-right">成交</th><th className="text-right">平均毛利率</th><th className="text-right">低于底线</th><th className="text-right">报价耗时(分钟)</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.sales}>
                <td>{r.sales}</td>
                <td className="text-right">{r.quotes}</td>
                <td className="text-right">{r.sent}</td>
                <td className="text-right">{r.won}</td>
                <td className="text-right">{r.margin ? `${r.margin}%` : "—"}</td>
                <td className="text-right">{r.below}</td>
                <td className="text-right">{r.median_minutes ?? "—"}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={7} className="py-6 text-center text-slate-500">本月无数据</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
