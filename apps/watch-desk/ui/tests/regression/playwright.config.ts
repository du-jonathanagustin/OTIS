import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  outputDir: mkdtempSync(join(tmpdir(), "otis-regression-")),
  workers: 1,
  updateSnapshots: "none",
  forbidOnly: true,
  timeout: 90000,
  use: {
    headless: true,
    timezoneId: "UTC",
    colorScheme: "light",
    locale: "en-US",
    serviceWorkers: "block",
    reducedMotion: "reduce",
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "firefox", testIgnore: "visual.spec.ts", use: { browserName: "firefox" } },
    { name: "webkit", testIgnore: "visual.spec.ts", use: { browserName: "webkit" } },
  ],
});
