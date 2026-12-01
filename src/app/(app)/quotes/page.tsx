import Link from "next/link";
import { getDb } from "@/db";
import { requireUser } from "@/lib/auth";
import { canQuote, canSeeSales } from "@/lib/perm";
import { listQuotes } from "@/lib/services/quotes";
import { formatMoney } from "@/lib/pricing";
import { CUSTOMER_TYPE_LABEL, STATUS_COLOR, STATUS_LABEL } from "@/lib/labels";

export default async function QuotesPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const user = await requireUser(canSeeSales);
  const { status } = await searchParams;
  const rows = await listQuotes(await getDb(), user, { status });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">
          {status === "pending_approval" ? "待审批报价 / Báo giá chờ duyệt" : "报价单 / Báo giá"}
        </h1>
        <div className="flex flex-wrap gap-2">
          <div className="flex gap-1 text-xs">
            {["", "draft", "pending_approval", "finalized", "won"].map((s) => (
              <Link key={s} href={s ? `/quotes?status=${s}` : "/quotes"} className={`rounded px-2 py-1 ${status === s || (!status && !s) ? "bg-sky-100 text-sky-800" : "bg-white text-slate-600"}`}>
                {s ? STATUS_LABEL[s] : "全部 Tất cả"}
              </Link>
            ))}
          </div>
          {canQuote(user.role) && <Link href="/quotes/new" className="btn-primary">+ 新建报价 Tạo báo giá</Link>}
        </div>
      </div>
      <div className="card overflow-x-auto !p-0">
        <table className="tbl">
          <thead>
            <tr>
              <th>单号 Số</th>
              <th>客户 Khách hàng</th>
              <th>类型 Loại</th>
              <th>业务员 NV</th>
              <th className="text-right">金额(未税) Tiền</th>
              <th>状态 Trạng thái</th>
              <th>有效期 Hiệu lực</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="whitespace-nowrap">
                  <Link className="text-sky-700 hover:underline" href={`/quotes/${r.id}`}>
                    {r.quoteNo}{r.revision ? ` R${r.revision}` : ""}
                  </Link>
                  {r.belowMin && <span className="ml-1 rounded bg-red-100 px-1 text-xs text-red-700">低毛利</span>}
                </td>
                <td>{r.customerName}</td>
                <td className="whitespace-nowrap">{CUSTOMER_TYPE_LABEL[r.customerType]}</td>
                <td className="whitespace-nowrap">{r.salesName}</td>
                <td className="text-right whitespace-nowrap">{formatMoney(r.total, r.currency)} {r.currency}</td>
                <td><span className={`rounded px-1.5 py-0.5 text-xs whitespace-nowrap ${STATUS_COLOR[r.status]}`}>{STATUS_LABEL[r.status]}</span></td>
                <td className="whitespace-nowrap">{r.validUntil}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={7} className="py-8 text-center text-slate-500">暂无报价 / Chưa có báo giá</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
