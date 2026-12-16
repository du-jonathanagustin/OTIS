// The local launcher copies this config into the disposable app.
import { join, resolve } from "node:path";
import { defineConfig } from "@playwright/test";
import journey from "../../../ark/pipeline/playwright.config";

const run = resolve("..");
if (
  !/[/\\]otis-journeys-[a-zA-Z0-9]{6}$/.test(run) ||
  process.cwd() !== join(run, "app") ||
  process.env.ARK_JOURNEY_CONTEXT !== join(run, "context.json")
) {
  throw Error("Use record-journeys.mjs so results stay inside a fresh private directory.");
}
const outputDir = join(run, "results");
export default defineConfig({
  ...journey,
  outputDir,
  workers: 1,
  reporter: [["line"], ["json", { outputFile: join(outputDir, "report.json") }]],
  use: { ...journey.use, video: "on" },
});
