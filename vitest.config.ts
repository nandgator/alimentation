import { join } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The web app's "@/..." alias (apps/web/vite.config.ts, tsconfig.json), for tests that import its components.
  resolve: { alias: { "@": join(import.meta.dirname, "apps/web/src") } },
  test: {
    include: [
      "packages/*/test/**/*.test.ts",
      "apps/api/test/**/*.test.ts",
      "apps/web/src/**/*.test.ts",
      "apps/reference/test/**/*.test.ts",
    ],
    globalSetup: ["apps/api/test/support/global-sweep.ts"],
    // Most API tests make a real Postgres database and migrate it, so a few hundred milliseconds is ordinary and not
    // worth a yellow line; slower than this is.
    slowTestThreshold: 2000,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
