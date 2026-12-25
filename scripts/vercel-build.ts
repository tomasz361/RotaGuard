/** Prepares the database before a Vercel production build. Previews leave it alone, so an unmerged branch can't change live data. */
import { migrate, openDb } from "../src/server/db.ts";
import { seedDemo } from "../src/server/demo.ts";

if (process.env.VERCEL_ENV === "production") {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set. In Vercel, open Storage, add a Neon database to this project, then redeploy.");
    process.exit(1);
  }
  const d = await openDb();
  try {
    await migrate(d, console.log);
    const [{ n }] = await d.q("select count(*) n from organisations");
    if (process.env.SEED_DEMO === "1" && Number(n) === 0) await seedDemo(d, new Date(), console.log);
    console.log("Database is ready.");
  } finally { await d.close(); }
}
