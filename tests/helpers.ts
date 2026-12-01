import { openPglite, setDb, type DB } from "@/db";
import { seedDemo } from "@/lib/seed";
import type { Actor } from "@/lib/services/quotes";

export async function freshDb() {
  const db = await openPglite("memory://");
  setDb(db);
  const seed = await seedDemo(db);
  const actor = (username: keyof typeof seed.users): Actor => {
    const u = seed.users[username];
    return { id: u.id, role: u.role, name: u.name };
  };
  return { db: db as DB, seed, actor };
}
