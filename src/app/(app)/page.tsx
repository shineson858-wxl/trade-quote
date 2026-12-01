import Link from "next/link";
import { and, count, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { costTasks, purchasePrices, quotes } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { canApprove, canEditPurchasePrices, canQuote, canSeeAllQuotes, canSeeSales } from "@/lib/perm";
import { ROLE_LABEL } from "@/components/Nav";

export default async function Home({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const user = await requireUser();
  const { denied } = await searchParams;
  const db = await getDb();
  const r = user.role;
  const cards: { href: string; title: string; value?: number; hint: string; tone?: string }[] = [];

  if (canSeeSales(r)) {
    const own = canSeeAllQuotes(r) ? undefined : eq(quotes.salesUserId, user.id);
    const [drafts] = await db.select({ n: count() }).from(quotes).where(and(own, sql`${quotes.status} in ('draft','rejected')`));
    cards.push({ href: "/quotes?status=draft", title: "草稿 / 被退回", value: drafts.n, hint: "继续编辑并定稿 / Tiếp tục soạn" });
  }
  if (canApprove(r)) {
    const [p] = await db.select({ n: count() }).from(quotes).where(eq(quotes.status, "pending_approval"));
    cards.push({ href: "/quotes?status=pending_approval", title: "待我审批 Chờ duyệt", value: p.n, hint: "低于最低毛利或 DDP 的报价", tone: p.n ? "text-amber-700" : "" });
  }
  if (canEditPurchasePrices(r)) {
    const [t] = await db.select({ n: count() }).from(costTasks).where(eq(costTasks.status, "open"));
    const [exp] = await db
      .select({ n: count() })
      .from(purchasePrices)
      .where(sql`${purchasePrices.validTo} is not null and ${purchasePrices.validTo} < current_date`);
    cards.push({ href: "/tasks", title: "待补录采购价 Cần bổ sung giá", value: t.n, hint: "报价时发现无成本的商品", tone: t.n ? "text-amber-700" : "" });
    cards.push({ href: "/prices?expired=1", title: "已过期采购价 Giá hết hạn", value: exp.n, hint: "请向供应商更新报价" });
  }

  return (
    <div className="space-y-4">
      {denied && <div className="rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-800">无权访问该页面 / Không có quyền truy cập</div>}
      <div>
        <h1 className="text-lg font-semibold">你好 Xin chào，{user.name}</h1>
        <p className="text-sm text-slate-500">{ROLE_LABEL[r]}</p>
      </div>
      {canQuote(r) && (
        <Link href="/quotes/new" className="card flex items-center justify-between border-sky-200 bg-sky-50 hover:bg-sky-100">
          <div>
            <div className="font-semibold text-sky-900">+ 新建报价 / Tạo báo giá</div>
            <div className="text-sm text-sky-800">选客户 → 粘贴询价 → 系统带出建议售价和上次成交价</div>
          </div>
          <span className="text-2xl text-sky-700">→</span>
        </Link>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => (
          <Link key={c.href} href={c.href} className="card hover:bg-slate-50">
            <div className="text-sm text-slate-600">{c.title}</div>
            <div className={`text-2xl font-semibold ${c.tone ?? ""}`}>{c.value ?? ""}</div>
            <div className="text-xs text-slate-500">{c.hint}</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
