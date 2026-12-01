"use client";
import { useActionState, useEffect, useRef } from "react";
import type { ActionResult } from "@/lib/action";

type Props = {
  action: (prev: unknown, form: FormData) => Promise<ActionResult>;
  children: React.ReactNode;
  submit?: string;
  className?: string;
  resetOnSuccess?: boolean;
  okText?: string;
  danger?: boolean;
};

/** Form bound to a server action; shows the server's error (or a success note) under the fields. */
export function ActionForm({ action, children, submit = "保存 Lưu", className = "", resetOnSuccess = true, okText = "已保存 / Đã lưu", danger }: Props) {
  const [state, run, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok && resetOnSuccess) ref.current?.reset();
  }, [state, resetOnSuccess]);
  return (
    <form ref={ref} action={run} className={className}>
      {children}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className={danger ? "btn-danger" : "btn-primary"} disabled={pending}>{pending ? "…" : submit}</button>
        {state && !state.ok && <span className="text-sm text-red-600">{state.error}</span>}
        {state?.ok && okText && <span className="text-sm text-emerald-700">{okText}</span>}
      </div>
    </form>
  );
}

export function F({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="label">{label}</span>
      {children}
    </label>
  );
}
