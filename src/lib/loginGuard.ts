/**
 * Brute-force guard: 5 wrong passwords for one username within 15 minutes lock that username for 15 minutes.
 * Kept in memory (one server process); a restart clears it, which is acceptable for an office system.
 */
export const MAX_FAILURES = 5;
export const LOCK_MS = 15 * 60 * 1000;

type Entry = { failures: number[]; lockedUntil: number };
const g = globalThis as unknown as { __loginGuard?: Map<string, Entry> };
const store: Map<string, Entry> = (g.__loginGuard ??= new Map());
const key = (username: string) => username.trim().toLowerCase();

/** Minutes left on a lock, or 0. */
export function lockedMinutes(username: string, now = Date.now()) {
  const e = store.get(key(username));
  return e && e.lockedUntil > now ? Math.ceil((e.lockedUntil - now) / 60000) : 0;
}

export function recordFailure(username: string, now = Date.now()) {
  const k = key(username);
  const e = store.get(k) ?? { failures: [], lockedUntil: 0 };
  e.failures = [...e.failures.filter((t) => now - t < LOCK_MS), now];
  if (e.failures.length >= MAX_FAILURES) {
    e.lockedUntil = now + LOCK_MS;
    e.failures = [];
  }
  store.set(k, e);
}

export function recordSuccess(username: string) {
  store.delete(key(username));
}
