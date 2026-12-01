"use server";
import { redirect } from "next/navigation";
import { login, logout } from "@/lib/auth";

export async function loginAction(_: unknown, form: FormData) {
  const ok = await login(String(form.get("username") ?? ""), String(form.get("password") ?? ""));
  if (!ok) return { error: "用户名或密码错误 / Sai tên đăng nhập hoặc mật khẩu" };
  redirect("/");
}

export async function logoutAction() {
  await logout();
  redirect("/login");
}
