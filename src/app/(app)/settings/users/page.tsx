import Link from "next/link";
import { asc } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { canManageUsers } from "@/lib/perm";
import { ROLE_LABEL } from "@/components/Nav";
import { ActionForm, F } from "@/components/ActionForm";
import { saveUserAction } from "../../master-actions";

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const me = await requireUser(canManageUsers);
  const { edit } = await searchParams;
  const db = await getDb();
  const rows = await db
    .select({ id: users.id, username: users.username, name: users.name, role: users.role, active: users.active })
    .from(users)
    .orderBy(asc(users.username));
  const e = edit ? rows.find((r) => r.id === Number(edit)) : undefined;
  const roles = Object.keys(ROLE_LABEL).filter((r) => r !== "admin" || me.role === "admin");
  return (
    <div className="space-y-3">
      <h1 className="text-lg font-semibold">用户 / Người dùng</h1>
      <div className="card">
        <h2 className="mb-2 font-medium">{e ? `编辑 ${e.username}` : "新增用户 / Thêm người dùng"}</h2>
        <ActionForm action={saveUserAction} resetOnSuccess={!e}>
          {e && <input type="hidden" name="id" value={e.id} />}
          <div className="grid gap-2 sm:grid-cols-4">
            <F label="用户名 Tên đăng nhập">
              <input name="username" className="input" required={!e} disabled={!!e} defaultValue={e?.username} />
            </F>
            <F label="姓名 Họ tên"><input name="name" className="input" defaultValue={e?.name} /></F>
            <F label="角色 Vai trò">
              <select name="role" className="input" defaultValue={e?.role ?? "sales"}>
                {roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </select>
            </F>
            <F label={e ? "新密码（留空不改）" : "密码（至少 8 位）"}>
              <input name="password" type="password" className="input" autoComplete="new-password" />
            </F>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="active" defaultChecked={e ? e.active : true} />启用 Hoạt động
            </label>
          </div>
        </ActionForm>
        {e && <Link href="/settings/users" className="mt-2 inline-block text-sm text-sky-700">取消</Link>}
      </div>
      <div className="card overflow-x-auto !p-0">
        <table className="tbl">
          <thead><tr><th>用户名</th><th>姓名</th><th>角色</th><th>状态</th><th></th></tr></thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id}>
                <td>{u.username}</td>
                <td>{u.name}</td>
                <td>{ROLE_LABEL[u.role]}</td>
                <td>{u.active ? "启用" : "停用"}</td>
                <td>{(u.role !== "admin" || me.role === "admin") && <Link className="text-sky-700" href={`/settings/users?edit=${u.id}`}>编辑</Link>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
