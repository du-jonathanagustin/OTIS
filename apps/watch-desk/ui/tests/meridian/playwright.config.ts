import { defineConfig } from "@playwright/test";
import { join } from "node:path";
import { evidenceRoot, loopbackOrigin, workerEvidence } from "./isolation";

// A repeated run would mutate the already-decided fixture. Reject output overrides
// before Playwright can clean an arbitrary directory or allocate video paths.
if (process.argv.some((arg) => /^--(?:repeat-each|output)(?:=|$)/.test(arg))) {
  throw Error("Meridian requires a single execution and a private output directory");
}

const input = process.env.PRIORITY_3_BASE_URL;
const baseURL = input === undefined ? undefined : loopbackOrigin(input);
if (process.env.TEST_WORKER_INDEX === undefined) {
  process.env.OTIS_MERIDIAN_RUN = evidenceRoot();
  console.log("Meridian evidence", process.env.OTIS_MERIDIAN_RUN);
}
const run = workerEvidence(process.env.OTIS_MERIDIAN_RUN);

export default defineConfig({
  testDir: ".",
  testMatch: "conflict.meridian.ts",
  outputDir: join(run, "results"),
  workers: 1,
  retries: 0,
  repeatEach: 1,
  forbidOnly: true,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: [["line"], ["json", { outputFile: join(run, "results.json") }]],
  use: {
    baseURL,
    browserName: "chromium",
    headless: true,
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
    viewport: { width: 1440, height: 1100 },
    timezoneId: "UTC",
    serviceWorkers: "block",
    screenshot: { mode: "only-on-failure", fullPage: true },
    video: "on",
    trace: "off",
  },
});
