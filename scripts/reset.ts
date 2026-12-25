import fs from "node:fs";
import path from "node:path";
// Only ever touches the local demo database. A real server has to be reset by hand.
if (process.env.DATABASE_URL) { console.error("DATABASE_URL is set. db:reset only works on the local demo database."); process.exit(1); }
fs.rmSync(path.join(process.cwd(), ".data"), { recursive: true, force: true });
await import("./seed.ts");
