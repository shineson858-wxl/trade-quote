import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { APP_COMMIT, APP_VERSION } from "@/lib/version";

/** For uptime checks and the deployment scripts: 200 when the app and the database answer. No login, no data. */
export async function GET() {
  const t0 = Date.now();
  try {
    const db = await getDb();
    await db.execute(sql`select 1`);
    return Response.json({ ok: true, version: APP_VERSION, commit: APP_COMMIT, dbMs: Date.now() - t0 });
  } catch {
    return Response.json({ ok: false, version: APP_VERSION, commit: APP_COMMIT }, { status: 503 });
  }
}
