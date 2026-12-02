import { requireUser } from "@/lib/auth";
import { ROLE_LABEL } from "@/components/Nav";
import { ActionForm, F } from "@/components/ActionForm";
import { changePasswordAction } from "@/app/actions";

export default async function AccountPage() {
  const user = await requireUser();
  return (
    <div className="mx-auto max-w-md space-y-3">
      <h1 className="text-lg font-semibold">我的账号 / Tài khoản</h1>
      <p className="text-sm text-slate-600">{user.name} · {ROLE_LABEL[user.role]}</p>
      <div className="card">
        <h2 className="mb-2 font-medium">修改密码 / Đổi mật khẩu</h2>
        <ActionForm action={changePasswordAction} submit="修改 / Đổi" okText="密码已修改 / Đã đổi mật khẩu">
          <div className="space-y-2">
            <F label="原密码 / Mật khẩu hiện tại"><input name="current" type="password" className="input" autoComplete="current-password" required /></F>
            <F label="新密码（至少 8 位）/ Mật khẩu mới"><input name="next" type="password" className="input" autoComplete="new-password" required minLength={8} /></F>
            <F label="再输一次新密码 / Nhập lại"><input name="confirm" type="password" className="input" autoComplete="new-password" required minLength={8} /></F>
          </div>
        </ActionForm>
      </div>
    </div>
  );
}
