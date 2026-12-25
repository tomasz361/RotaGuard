import { migrate, openDb } from "../src/server/db.ts";
import { seedDemo, DEMO } from "../src/server/demo.ts";
const d = await openDb();
await migrate(d);
const [{ n }] = await d.q("select count(*) n from organisations");
if (Number(n) > 0) { console.error("This database already has customers in it, so the demo data was not added."); await d.close(); process.exit(1); }
if (d.kind === "postgres" && process.env.SEED_DEMO !== "1") { console.error("Set SEED_DEMO=1 to add demo data to a PostgreSQL server."); await d.close(); process.exit(1); }
const t0 = Date.now();
await seedDemo(d, new Date(), console.log);
console.log(`\nDemo data ready in ${((Date.now() - t0) / 1000).toFixed(1)}s.\nSign in with ${DEMO.email} / ${DEMO.password}\nKiosk PIN for every demo staff member: ${DEMO.pin}`);
await d.close();
