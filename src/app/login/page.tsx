import { LoginForm } from "./LoginForm";

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-sm">
        <h1 className="mb-1 text-lg font-semibold">报价系统 · Hệ thống báo giá</h1>
        <p className="mb-4 text-xs text-slate-500">价格库 · 报价 · 毛利管控</p>
        <LoginForm />
      </div>
    </main>
  );
}
