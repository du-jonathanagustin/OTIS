// Local diagnostic only. Run from a prepared apps/watch-desk checkout.
// --list permits discovery without a binary. No package managers or uploads.
import { spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.cwd();
const tools = realpathSync(
  process.env.OTIS_JOURNEY_MODULES || "ark/pipeline/toolchain/node_modules",
);
const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--list" && !/^[a-z0-9][a-z0-9-]*$/.test(arg))) {
  throw Error("Use --list or spec name fragments only, so output stays local.");
}
const run = mkdtempSync(join(realpathSync(tmpdir()), "otis-journeys-"));
if (spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: run }).status !== 128) {
  throw Error("Choose a temporary directory outside Git.");
}
console.log("Journey evidence", run);
const app = join(run, "app");
const binary = join(app, "bin/app");
const dataRoot = join(run, "data");
mkdirSync(dataRoot);
mkdirSync(join(app, "bin"), { recursive: true });
if (!args.includes("--list")) {
  accessSync("bin/app", constants.X_OK);
  copyFileSync("bin/app", binary);
}
for (const file of [
  "package.json",
  "ui/tests/journey",
  "ark/pipeline/journey-stack.ts",
  "ark/pipeline/journey-process.ts",
  "ark/pipeline/playwright.config.ts",
  "ark/pipeline/journey-test",
]) {
  cpSync(join(root, file), join(app, file), { recursive: true });
}
// Only the specs import Ark's guarded fixture. It delegates to the same
// Playwright instance as the CLI through ark/node_modules.
symlinkSync(tools, join(app, "node_modules"));
symlinkSync(tools, join(app, "ark/node_modules"));
mkdirSync(join(app, "ui/node_modules/@playwright"), { recursive: true });
symlinkSync(join(app, "ark/pipeline/journey-test"), join(app, "ui/node_modules/@playwright/test"));
const context = join(run, "context.json");
writeFileSync(context, JSON.stringify({ root: app, binary, dataRoot, uploadArtifacts: false }));
mkdirSync(join(app, "ui/tests/local"), { recursive: true });
copyFileSync(
  new URL("./journeys.config.ts", import.meta.url),
  join(app, "ui/tests/local/journeys.config.ts"),
);
const result = spawnSync(
  process.execPath,
  [
    join(tools, "@playwright/test/cli.js"),
    "test",
    "-c",
    "ui/tests/local/journeys.config.ts",
    ...args,
  ],
  {
    cwd: app,
    stdio: "inherit",
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: run,
      ARK_JOURNEY_CONTEXT: context,
    },
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
