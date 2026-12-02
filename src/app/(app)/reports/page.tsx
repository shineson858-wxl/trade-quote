import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { requireUser } from "@/lib/auth";
import { canSeeAllQuotes } from "@/lib/perm";

type Row = { sales: string; quotes: number; sent: number; won: number; below: number; margin: string | null; median_minutes: string | null };
type Summary = {
  quotes: number;
  sent: number;
  won: number;
  margin: string | null;
  median_minutes: string | null;
  unapproved_low: number;
  approved_low: number;
  prefills: number;
  prefill_median_s: string | null;
  prefill_within_15s: string | null;
};

/**
 * Monthly report with the PRD V1.4 §6 pilot metrics computed from the system's own records:
 * quote time, average margin, low-margin quotes sent without approval (target 0), draft speed (target ≤ 15 s).
 * Baseline comparison and usage rate need the paper baseline sheet and are entered at the gate review.
 */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  await requireUser(canSeeAllQuotes);
  const { month } = await searchParams;
  const m = /^\d{4}-\d{2}$/.test(month ?? "") ? month! : new Date().toISOString().slice(0, 7);
  const db = await getDb();
  const lineAgg = sql`
    select ql.quote_id, sum(ql.qty * ql.unit_price) as revenue, sum(ql.qty * ql.unit_cost) as cost,
           bool_and(ql.unit_cost is not null) as all_cost, bool_or(ql.below_min) as below
    from quote_lines ql group by ql.quote_id`;
  const res = await db.execute(sql`
    with q as (
      select q.*, u.name as sales_name from quotes q join users u on u.id = q.sales_user_id
      where to_char(q.created_at, 'YYYY-MM') = ${m}
    ), lines as (${lineAgg})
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
  const sres = await db.execute(sql`
    with q as (select * from quotes where to_char(created_at, 'YYYY-MM') = ${m}),
    lines as (${lineAgg}),
    pf as (select (detail->>'ms')::numeric as ms from audit_log where action = 'prefill' and to_char(created_at, 'YYYY-MM') = ${m})
    select
      (select count(*) from q)::int as quotes,
      (select count(*) from q where status in ('finalized','won','lost'))::int as sent,
      (select count(*) from q where status = 'won')::int as won,
      (select round(100 * sum(l.revenue - l.cost) / nullif(sum(l.revenue), 0), 2)::text
         from q join lines l on l.quote_id = q.id where q.status = 'won' and l.all_cost) as margin,
      (select round((percentile_cont(0.5) within group (order by extract(epoch from (finalized_at - created_at)) / 60))::numeric, 1)::text
         from q where finalized_at is not null) as median_minutes,
      (select count(*) from q join lines l on l.quote_id = q.id where l.below and q.status in ('finalized','won','lost') and q.approved_by is null)::int as unapproved_low,
      (select count(*) from q join lines l on l.quote_id = q.id where l.below and q.approved_by is not null and q.status in ('finalized','won','lost'))::int as approved_low,
      (select count(*) from pf)::int as prefills,
      (select round((percentile_cont(0.5) within group (order by ms) / 1000)::numeric, 1)::text from pf) as prefill_median_s,
      (select round(100.0 * count(*) filter (where ms <= 15000) / nullif(count(*), 0), 0)::text from pf) as prefill_within_15s
  `);
  const s = (sres as unknown as { rows: Summary[] }).rows[0];
  const card = (label: string, value: string, hint: string, bad = false) => (
    <div className="card">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-2xl font-semibold ${bad ? "text-red-700" : ""}`}>{value}</div>
      <div className="text-xs text-slate-500">{hint}</div>
    </div>
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">月度报表与试运行指标 / Báo cáo tháng</h1>
        <form className="flex gap-2">
          <input type="month" name="month" defaultValue={m} className="input" />
          <button className="btn">查看</button>
        </form>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {card("报价单 / 已发出 / 成交", `${s.quotes} / ${s.sent} / ${s.won}`, s.sent ? `成交率 ${Math.round((100 * s.won) / s.sent)}%` : "成交率 —")}
        {card("平均毛利率（已成交）", s.margin ? `${s.margin}%` : "—", "目标：不低于基线")}
        {card("报价耗时中位数", s.median_minutes ? `${s.median_minutes} 分钟` : "—", "从新建到定稿；目标比基线缩短 50%")}
        {card("未经审批的低毛利报价", String(s.unapproved_low), `目标 0；经审批放行 ${s.approved_low} 份`, s.unapproved_low > 0)}
        {card("AI 预填出草稿", s.prefill_median_s ? `${s.prefill_median_s} 秒` : "—", `共 ${s.prefills} 次；≤15 秒占 ${s.prefill_within_15s ?? "—"}%（目标 ≤ 15 秒）`, s.prefill_median_s != null && Number(s.prefill_median_s) > 15)}
      </div>
      <p className="text-xs text-slate-500">
        报价金额错误份数和系统使用率需要人工核对（会计抽查、业务员基线记录表），在闸门评审时补充。
        <a className="ml-1 text-sky-700 underline" href="/api/baseline-template">下载基线记录表</a>
      </p>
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
