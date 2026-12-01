/** Applies pending migrations in ./drizzle to DATABASE_URL (or the embedded PGlite database). */
import { getDb } from "../src/db";

await getDb();
console.log("Migrations applied.");
process.exit(0);
