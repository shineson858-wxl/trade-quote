import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLog, users } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { lockedMinutes, recordFailure, recordSuccess } from "@/lib/loginGuard";
import type { Role } from "@/lib/perm";
import type { Actor } from "@/lib/services/quotes";

const COOKIE = "tq_session";
const MAX_AGE = 60 * 60 * 12;

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s && process.env.NODE_ENV === "production") throw new Error("SESSION_SECRET is required in production");
  return new TextEncoder().encode(s || "dev-only-insecure-secret-change-me");
}

export type LoginResult = { ok: true } | { ok: false; lockedMinutes?: number };

export async function login(username: string, password: string): Promise<LoginResult> {
  const locked = lockedMinutes(username);
  if (locked) return { ok: false, lockedMinutes: locked };
  const db = await getDb();
  const [u] = await db.select().from(users).where(eq(users.username, username.trim()));
  const valid = !!u && u.active && (await bcrypt.compare(password, u.passwordHash));
  if (!valid) {
    recordFailure(username);
    if (u) await db.insert(auditLog).values({ userId: u.id, action: "login_failed", entity: "user", entityId: u.id });
    const nowLocked = lockedMinutes(username);
    return nowLocked ? { ok: false, lockedMinutes: nowLocked } : { ok: false };
  }
  recordSuccess(username);
  await db.insert(auditLog).values({ userId: u.id, action: "login", entity: "user", entityId: u.id });
  const token = await new SignJWT({ uid: u.id })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(secret());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.INSECURE_COOKIE !== "1",
    path: "/",
    maxAge: MAX_AGE,
  });
  return { ok: true };
}

/** Self-service password change; the current password is required. */
export async function changeOwnPassword(userId: number, current: string, next: string) {
  if (next.length < 8) throw new AppError("invalid", "新密码至少 8 位 / Mật khẩu mới ít nhất 8 ký tự");
  if (next === current) throw new AppError("invalid", "新密码不能和原密码相同 / Mật khẩu mới phải khác");
  const db = await getDb();
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u || !(await bcrypt.compare(current, u.passwordHash))) throw new AppError("invalid", "原密码不正确 / Mật khẩu hiện tại không đúng");
  await db.update(users).set({ passwordHash: await bcrypt.hash(next, 10) }).where(eq(users.id, userId));
  await db.insert(auditLog).values({ userId, action: "password_changed", entity: "user", entityId: userId });
}

export async function logout() {
  (await cookies()).delete(COOKIE);
}

/** Current user, re-read from the database on every request so role changes and deactivation apply at once. */
export async function currentUser(): Promise<Actor | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    const db = await getDb();
    const [u] = await db
      .select({ id: users.id, role: users.role, name: users.name, active: users.active })
      .from(users)
      .where(eq(users.id, Number(payload.uid)));
    if (!u || !u.active) return null;
    return { id: u.id, role: u.role as Role, name: u.name };
  } catch {
    return null;
  }
}

export async function requireUser(check?: (r: Role) => boolean): Promise<Actor> {
  const u = await currentUser();
  if (!u) redirect("/login");
  if (check && !check(u.role)) redirect("/?denied=1");
  return u;
}

export const hashPassword = (p: string) => bcrypt.hash(p, 10);
