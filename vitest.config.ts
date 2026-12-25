import path from "node:path";
import { defineConfig } from "vitest/config";
export default defineConfig({ resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } }, test: { include: ["tests/*.test.ts"], // Test files share one server database, so they must not run side by side there.
  fileParallelism: !process.env.TEST_DATABASE_URL, testTimeout: 60_000, hookTimeout: 60_000 } });
