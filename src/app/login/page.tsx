import { LoginForm } from "./LoginForm";
import { APP_BUILT, versionLabel } from "@/lib/version";

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-sm">
        <h1 className="mb-1 text-lg font-semibold">报价系统 · Hệ thống báo giá</h1>
        <p className="mb-4 text-xs text-slate-500">价格库 · 报价 · 毛利管控</p>
        <LoginForm />
        <p className="mt-4 text-center text-[11px] text-slate-400">{versionLabel()} · {APP_BUILT}</p>
      </div>
    </main>
  );
}
