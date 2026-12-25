import { migrate, openDb } from "../src/server/db.ts";
const d = await openDb();
await migrate(d, console.log);
console.log(`Database is up to date (${d.kind}).`);
await d.close();
