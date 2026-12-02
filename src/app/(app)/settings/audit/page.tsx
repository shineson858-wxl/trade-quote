import Link from "next/link";
import { and, desc, eq, gte } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLog, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { canManageUsers } from "@/lib/perm";

const ACTION_LABEL: Record<string, string> = {
  create: "新建",
  update: "修改",
  save: "保存",
  submit: "提交审批",
  finalize: "定稿",
  approve: "批准",
  reject: "退回",
  won: "成交",
  lost: "未成交",
  revise: "修订",
  reprice: "重新报价",
  import_prices: "导入价格表",
  prefill: "AI 预填",
  web_price_search: "网络查价",
  web_price_confirm: "采用网络价",
  ai_import_costs: "AI 查进口费用",
  verify: "核实生效",
  price_lookup: "预填查价",
  login: "登录",
  login_failed: "登录失败",
  password_changed: "修改密码",
};

/** Who did what and when (manager / admin). Kept forever; nothing here can be edited. */
export default async function AuditPage({ searchParams }: { searchParams: Promise<{ user?: string; action?: string; days?: string }> }) {
  await requireUser(canManageUsers);
  const sp = await searchParams;
  const db = await getDb();
  const days = Math.min(Math.max(Number(sp.days) || 7, 1), 365);
  const since = new Date(Date.now() - days * 86400_000);
  const rows = await db
    .select({ a: auditLog, name: users.name })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.userId))
    .where(and(gte(auditLog.createdAt, since), sp.user ? eq(auditLog.userId, Number(sp.user)) : undefined, sp.action ? eq(auditLog.action, sp.action) : undefined))
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(500);
  const people = await db.select({ id: users.id, name: users.name }).from(users);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">操作日志 / Nhật ký thao tác</h1>
        <form className="flex flex-wrap gap-2 text-sm">
          <select name="user" className="input w-40" defaultValue={sp.user ?? ""}>
            <option value="">全部人员</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <select name="action" className="input w-40" defaultValue={sp.action ?? ""}>
            <option value="">全部操作</option>
            {Object.entries(ACTION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select name="days" className="input w-28" defaultValue={String(days)}>
            {[1, 7, 30, 90, 365].map((d) => <option key={d} value={d}>近 {d} 天</option>)}
          </select>
          <button className="btn">筛选</button>
        </form>
      </div>
      <div className="card overflow-x-auto !p-0">
        <table className="tbl text-xs">
          <thead><tr><th>时间</th><th>人员</th><th>操作</th><th>对象</th><th>详情</th></tr></thead>
          <tbody>
            {rows.map(({ a, name }) => (
              <tr key={a.id}>
                <td className="whitespace-nowrap">{a.createdAt.toISOString().slice(0, 19).replace("T", " ")}</td>
                <td className="whitespace-nowrap">{name ?? "—"}</td>
                <td className="whitespace-nowrap">{ACTION_LABEL[a.action] ?? a.action}</td>
                <td className="whitespace-nowrap">
                  {a.entity === "quote" && a.entityId ? <Link className="text-sky-700" href={`/quotes/${a.entityId}`}>报价 #{a.entityId}</Link> : `${a.entity}${a.entityId ? ` #${a.entityId}` : ""}`}
                </td>
                <td className="max-w-[520px] truncate text-slate-500" title={a.detail ? JSON.stringify(a.detail) : ""}>{a.detail ? JSON.stringify(a.detail).slice(0, 160) : ""}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-slate-500">没有记录</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
