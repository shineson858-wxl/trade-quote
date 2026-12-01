import { openPglite, setDb, type DB } from "@/db";
import { seedDemo } from "@/lib/seed";
import type { Actor } from "@/lib/services/quotes";

let previous: DB | null = null;

export async function freshDb() {
  // Each in-memory PostgreSQL holds its own WASM heap; close the last one so long suites do not run out of memory.
  if (previous) await (previous as unknown as { $client: { close(): Promise<void> } }).$client.close().catch(() => {});
  const db = await openPglite("memory://");
  previous = db;
  setDb(db);
  const seed = await seedDemo(db);
  const actor = (username: keyof typeof seed.users): Actor => {
    const u = seed.users[username];
    return { id: u.id, role: u.role, name: u.name };
  };
  return { db: db as DB, seed, actor };
}
