import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import type { Role } from "@/lib/perm";
import type { Actor } from "@/lib/services/quotes";

const COOKIE = "tq_session";
const MAX_AGE = 60 * 60 * 12;

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s && process.env.NODE_ENV === "production") throw new Error("SESSION_SECRET is required in production");
  return new TextEncoder().encode(s || "dev-only-insecure-secret-change-me");
}

export async function login(username: string, password: string): Promise<boolean> {
  const db = await getDb();
  const [u] = await db.select().from(users).where(eq(users.username, username.trim()));
  if (!u || !u.active) return false;
  if (!(await bcrypt.compare(password, u.passwordHash))) return false;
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
  return true;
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
