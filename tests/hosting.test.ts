import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { migrate, openDb, setDb, type Db } from "@/server/db";
import { appUrl } from "@/server/env";
import { getFile, putFile, removeFile } from "@/server/integrations";
import { GET, POST } from "@/app/api/cron/daily/route";

let d: Db;
beforeAll(async () => {
  if (!process.env.TEST_DATABASE_URL) process.env.PGLITE_DIR = "memory://";
  d = await openDb(process.env.TEST_DATABASE_URL);
  if (d.kind === "postgres") await d.script("drop schema public cascade; create schema public");
  await migrate(d); setDb(d);
});
afterAll(() => d?.close());
afterEach(() => vi.unstubAllEnvs());

describe("site address", () => {
  it("prefers APP_URL, then Vercel's own address", () => {
    vi.stubEnv("APP_URL", ""); expect(appUrl()).toBe("http://localhost:3000");
    vi.stubEnv("VERCEL_URL", "preview-1.vercel.app"); vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "live.vercel.app");
    vi.stubEnv("VERCEL_ENV", "preview"); expect(appUrl()).toBe("https://preview-1.vercel.app");
    vi.stubEnv("VERCEL_ENV", "production"); expect(appUrl()).toBe("https://live.vercel.app");
    vi.stubEnv("APP_URL", "https://rotaguard.example/"); expect(appUrl()).toBe("https://rotaguard.example");
  });
});
describe("daily job", () => {
  const req = (secret?: string) => new Request("http://x/api/cron/daily", { headers: secret ? { authorization: `Bearer ${secret}` } : {} });
  it("refuses callers without the secret, by either method", async () => {
    expect((await GET(req("undefined"))).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "right"); expect((await GET(req())).status).toBe(401); expect((await POST(req("wrong"))).status).toBe(401);
  });
  it("runs for Vercel (GET) and Render (POST)", async () => {
    vi.stubEnv("CRON_SECRET", "right"); expect((await GET(req("right"))).status).toBe(200); expect((await POST(req("right"))).status).toBe(200);
  });
});
describe.runIf(process.env.TEST_DATABASE_URL)("certificates without R2, on a PostgreSQL server", () => {
  it("stores, returns and removes the exact bytes", async () => {
    const body = Buffer.from([0, 255, 1, 37, 80, 68, 70, 0]);
    await putFile("homes/a/1", body, "application/pdf");
    expect(await getFile("homes/a/1", "a.pdf")).toEqual({ body });
    await removeFile("homes/a/1"); await expect(getFile("homes/a/1", "a.pdf")).rejects.toThrow();
  });
});
