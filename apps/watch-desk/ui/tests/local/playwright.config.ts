import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

// Only the coordinator allocates a directory. Workers inherit its random basename.
if (process.env.TEST_WORKER_INDEX === undefined) {
  process.env.OTIS_RUN_NAME = basename(mkdtempSync(join(tmpdir(), "otis-browser-")));
}
const run = process.env.OTIS_RUN_NAME;
if (!run || !/^otis-browser-[a-zA-Z0-9]{6}$/.test(run))
  throw Error("Missing isolated run directory");
const outputDir = join(tmpdir(), run);
if (!process.env.TEST_WORKER_INDEX) console.log("Local Playwright output", outputDir);
export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  outputDir,
  reporter: [["line"], ["json", { outputFile: join(outputDir, "report.json") }]],
  workers: 1,
  retries: 0,
  forbidOnly: true,
  use: {
    browserName: "chromium",
    launchOptions: { slowMo: 220, executablePath: process.env.OTIS_CHROMIUM },
    serviceWorkers: "block",
    video: { mode: "on", size: { width: 1100, height: 850 } },
    viewport: { width: 1100, height: 850 },
    timezoneId: "America/New_York",
  },
});
