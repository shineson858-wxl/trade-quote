import { AppError } from "@/lib/errors";

export type ActionResult<T = unknown> = { ok: true; data: T } | { ok: false; error: string; details?: string[] };

/** Wrap a server action so business errors come back as data instead of a crash page. */
export async function act<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof AppError) return { ok: false, error: e.message, details: e.details };
    // Next.js redirects/notFound are thrown errors that must propagate.
    if (e && typeof e === "object" && "digest" in e) throw e;
    console.error(e);
    return { ok: false, error: "系统错误，请稍后重试 / Lỗi hệ thống" };
  }
}
