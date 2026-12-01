/**
 * npm run db:seed -- --demo        sample data + demo accounts (dev only; password demo1234)
 * ADMIN_PASSWORD=... npm run db:seed   production bootstrap: a single "admin" account
 */
import { count } from "drizzle-orm";
import { getDb } from "../src/db";
import { users } from "../src/db/schema";
import { DEMO_PASSWORD, seedAdmin, seedDemo } from "../src/lib/seed";

const db = await getDb();
const [{ n }] = await db.select({ n: count() }).from(users);
if (process.argv.includes("--demo")) {
  if (n > 0) {
    console.log("Database already has users; demo seed skipped.");
  } else {
    await seedDemo(db);
    console.log(`Demo data loaded. Accounts: admin, manager, sales1, sales2, buyer, finance — password ${DEMO_PASSWORD}`);
  }
} else {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw || pw.length < 10) {
    console.error("Set ADMIN_PASSWORD (at least 10 characters) to create the admin account, or pass --demo for sample data.");
    process.exit(1);
  }
  await seedAdmin(db, pw);
  console.log("Admin account ready (username: admin).");
}
process.exit(0);
