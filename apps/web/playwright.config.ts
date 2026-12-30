import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

/**
 * Drives the built app through a real browser, against the real server and a real Postgres:
 *   bun run --filter @alimentation/web test:e2e
 * Needs Postgres (ALIMENTATION_TEST_PG, a role able to create databases and roles). Locally,
 * PLAYWRIGHT_CHROMIUM_PATH can point at an installed Chromium.
 */
// The specs work out "today" as the kitchens they make do, and those are in India (`timezoneId` below). On a runner
// that keeps another time the two would be a day apart for some hours of every night. The servers stay on UTC, as
// they are where they run.
process.env.TZ = "Asia/Kolkata";
const PORT = Number(process.env.E2E_PORT ?? 18900);
const PG = process.env.ALIMENTATION_TEST_PG ?? "postgres://pgadmin@127.0.0.1:5432/postgres";
/** A second instance, for the specs that move a kitchen from one instance to another. */
const OTHER_PORT = Number(process.env.E2E_OTHER_PORT ?? 18901);
const OTHER_ORIGIN = `http://localhost:${OTHER_PORT}`;
const OTHER_TOKEN = "e2e-migration-token-0123456789abcdef";
// The two servers' state folders, shared with the workers and with the teardown (e2e/sweep.ts), which reads the
// control databases the servers made from them.
process.env.E2E_MAIN_DIR ||= mkdtempSync(join(tmpdir(), "alim-e2e-"));
process.env.E2E_OTHER_DIR ||= mkdtempSync(join(tmpdir(), "alim-e2e-other-"));
const MAIN_DIR = process.env.E2E_MAIN_DIR;
const OTHER_DIR = process.env.E2E_OTHER_DIR;
const launchOptions = { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined };

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 10_000 },
  workers: 1,
  // What the run made in Postgres is dropped when it ends.
  globalSetup: "./e2e/sweep.ts",
  reporter: [["list"]],
  outputDir: "test-results",
  // Reduced motion: the site honours it, and nothing is measured halfway through a fade.
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    launchOptions,
    reducedMotion: "reduce",
    // A new kitchen starts from what the browser says (WP-L). The specs are written for a kitchen in India, so the
    // browser is one; a spec for another region says so with `test.use({ locale, timezoneId })`.
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
  },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 }, launchOptions },
    },
    { name: "phone", use: { ...devices["Pixel 7"], launchOptions } },
  ],
  webServer: [
    {
      command: "node ../api/dist/node.mjs",
      url: `http://localhost:${PORT}/api/health`,
      timeout: 60_000,
      reuseExistingServer: false,
      env: {
        PORT: String(PORT),
        APP_ORIGIN: `http://localhost:${PORT}`,
        NODE_ENV: "development",
        TZ: "UTC",
        AUTH_DEV: "1",
        SIGNUP: "open",
        WEB_DIR: "./dist",
        INSTANCE_DIR: MAIN_DIR,
        PLACEMENT_ADMIN_URL: PG,
        OPERATOR_EMAILS: "operator@example.org",
        // The journey is a whole kitchen's life in one sitting: more requests than the free day of 1,000.
        FREE_LIMITS_JSON: JSON.stringify({ requestsPerDay: 5000 }),
        // …and the host's day grows with it, or the dearer kitchens would leave room for only a few.
        CAPACITY_JSON: JSON.stringify({ accountRequestsPerDay: 500_000 }),
      },
    },
    {
      command: "node ../api/dist/node.mjs",
      url: `${OTHER_ORIGIN}/api/health`,
      timeout: 60_000,
      reuseExistingServer: false,
      env: {
        PORT: String(OTHER_PORT),
        APP_ORIGIN: OTHER_ORIGIN,
        NODE_ENV: "development",
        TZ: "UTC",
        AUTH_DEV: "1",
        SIGNUP: "open",
        WEB_DIR: "./dist",
        INSTANCE_DIR: OTHER_DIR,
        PLACEMENT_ADMIN_URL: PG,
        MIGRATION_TOKEN: OTHER_TOKEN,
      },
    },
  ],
});
