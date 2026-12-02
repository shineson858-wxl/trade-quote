"use server";
import { redirect } from "next/navigation";
import { changeOwnPassword, currentUser, login, logout } from "@/lib/auth";
import { act } from "@/lib/action";

export async function loginAction(_: unknown, form: FormData) {
  const r = await login(String(form.get("username") ?? ""), String(form.get("password") ?? ""));
  if (!r.ok) {
    if (r.lockedMinutes) return { error: `连续输错密码，账号已锁定，请 ${r.lockedMinutes} 分钟后再试 / Tài khoản bị khóa tạm thời ${r.lockedMinutes} phút` };
    return { error: "用户名或密码错误 / Sai tên đăng nhập hoặc mật khẩu" };
  }
  redirect("/");
}

export async function logoutAction() {
  await logout();
  redirect("/login");
}

export async function changePasswordAction(_: unknown, form: FormData) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const next = String(form.get("next") ?? "");
  if (next !== String(form.get("confirm") ?? "")) return { ok: false as const, error: "两次输入的新密码不一致 / Mật khẩu nhập lại không khớp" };
  return act(async () => changeOwnPassword(user.id, String(form.get("current") ?? ""), next));
}
