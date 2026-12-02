import { sql } from "drizzle-orm";
import { openPglite, setDb, type DB } from "@/db";
import { seedDemo } from "@/lib/seed";
import type { Actor } from "@/lib/services/quotes";

// One embedded PostgreSQL per test worker, emptied before each test. Starting a new instance per test
// compiles PGlite's WASM again each time, which runs small machines out of memory.
let shared: Promise<DB> | null = null;

export async function freshDb() {
  shared ??= openPglite("memory://");
  const db = await shared;
  const tables = (await db.execute(sql`select tablename from pg_tables where schemaname = 'public'`)) as unknown as { rows: { tablename: string }[] };
  const names = tables.rows.map((r) => `"${r.tablename}"`).join(", ");
  if (names) await db.execute(sql.raw(`truncate ${names} restart identity cascade`));
  setDb(db);
  const seed = await seedDemo(db);
  const actor = (username: keyof typeof seed.users): Actor => {
    const u = seed.users[username];
    return { id: u.id, role: u.role, name: u.name };
  };
  return { db, seed, actor };
}
