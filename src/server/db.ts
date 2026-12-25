import fs from "node:fs";
import path from "node:path";
import pg from "pg";

/**
 * With DATABASE_URL set, RotaGuard uses that PostgreSQL server (Neon in production).
 * Without it, it runs PGlite, which is PostgreSQL compiled to WebAssembly, in ./.data for local demos.
 */
export interface Tx { q<T = any>(sql: string, params?: unknown[]): Promise<T[]> }
export interface Db extends Tx {
  tx<T>(fn: (t: Tx) => Promise<T>): Promise<T>;
  script(sql: string): Promise<void>;
  close(): Promise<void>;
  kind: "postgres" | "pglite";
}

const DATE = 1082, INT8 = 20, NUMERIC = 1700;

function postgres(url: string): Db {
  const types = {
    getTypeParser: (oid: number, format?: any) =>
      oid === DATE ? (v: string) => v : oid === INT8 || oid === NUMERIC ? (v: string) => Number(v) : pg.types.getTypeParser(oid, format),
  };
  // pg already treats "require" as "verify-full" but logs a warning each time. Naming it keeps the strict check and the logs clean.
  const connectionString = url.replace(/([?&]sslmode=)(?:prefer|require|verify-ca)(?=&|$)/, "$1verify-full");
  const pool = new pg.Pool({ connectionString, max: 10, types: types as any });
  pool.on("error", (e) => console.error("Idle database connection failed", e.message));
  return {
    kind: "postgres",
    q: async (sql, params) => (await pool.query(sql, params as any[])).rows,
    async tx(fn) {
      const c = await pool.connect();
      try {
        await c.query("begin");
        const out = await fn({ q: async (sql, params) => (await c.query(sql, params as any[])).rows });
        await c.query("commit");
        return out;
      } catch (e) {
        await c.query("rollback").catch(() => {});
        throw e;
      } finally { c.release(); }
    },
    script: async (sql) => { await pool.query(sql); },
    close: () => pool.end(),
  };
}

async function pglite(dir: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  if (dir !== "memory://") fs.mkdirSync(path.dirname(dir), { recursive: true });
  const lite = await PGlite.create(dir, { parsers: { [DATE]: (v) => v, [INT8]: Number, [NUMERIC]: Number } });
  return {
    kind: "pglite",
    q: async (sql, params) => (await lite.query(sql, params as any[])).rows as any[],
    tx: (fn) => lite.transaction((t) => fn({ q: async (sql, params) => (await t.query(sql, params as any[])).rows as any[] })) as any,
    script: async (sql) => { await lite.exec(sql); },
    close: () => lite.close(),
  };
}

export async function openDb(url = process.env.DATABASE_URL): Promise<Db> {
  return url ? postgres(url) : pglite(process.env.PGLITE_DIR ?? path.join(process.cwd(), ".data", "pg"));
}

// One handle per process. Next bundles each route separately, so a module-level variable is not enough.
const g = globalThis as unknown as { __rgDb?: Promise<Db> };
export const db = () => (g.__rgDb ??= openDb().then(async (d) => {
  if (d.kind === "pglite") await migrate(d);
  return d;
}).catch((e) => { g.__rgDb = undefined; throw e; }));
export const setDb = (d: Db) => { g.__rgDb = Promise.resolve(d); };

export async function migrate(d: Db, log: (s: string) => void = () => {}) {
  await d.script("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  const done = new Set((await d.q<{ name: string }>("select name from schema_migrations")).map((r) => r.name));
  const dir = path.join(process.cwd(), "db", "migrations");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    if (done.has(f)) continue;
    // Each file runs in one transaction with its own bookkeeping row, so a failure leaves nothing half-applied.
    await d.script(`begin;\n${fs.readFileSync(path.join(dir, f), "utf8")}\ninsert into schema_migrations(name) values ('${f}');\ncommit;`)
      .catch(async (e) => { await d.script("rollback").catch(() => {}); throw new Error(`Migration ${f} failed: ${e.message}`); });
    log(`applied ${f}`);
  }
}

/** Multi-row insert; every row must have the same keys. */
export async function insertMany(t: Tx, table: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  const chunk = Math.floor(30_000 / cols.length);
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const params: unknown[] = [];
    const values = part.map((r) => `(${cols.map((c) => { params.push(r[c]); return `$${params.length}`; }).join(",")})`);
    await t.q(`insert into ${table} (${cols.join(",")}) values ${values.join(",")}`, params);
  }
}
