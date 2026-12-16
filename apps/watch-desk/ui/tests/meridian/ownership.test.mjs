// Negative controls only. The runner trusts no caller-supplied evidence format.
// These tests exercise the real Playwright beforeAll prohibition, not a verifier.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(import.meta.resolve("@playwright/test/cli"));
const origin = "http://127.0.0.1:1";
const run = "fictional-run-A";
const claim = {
  origin,
  expires: "2099-01-01T00:00:00Z",
  proxy: run,
  rust: run,
  searchCluster: run,
  storage: run,
};

const cases = [
  ["absent", undefined],
  ["expired", { ...claim, expires: "2000-01-01T00:00:00Z" }],
  ...["proxy", "rust", "searchCluster", "storage"].map((resource) => [
    "mismatched " + resource,
    { ...claim, [resource]: "fictional-run-B" },
  ]),
  ["consistent but self-reported", claim],
];

for (const [scenario, evidence] of cases) {
  test("beforeAll prohibits execution with " + scenario + " evidence", () => {
    const root = mkdtempSync(join(tmpdir(), "meridian-refusal-"));
    const file = join(root, "claim.json");
    if (evidence) writeFileSync(file, JSON.stringify(evidence));
    // Even a broken prohibition cannot launch Chromium with this nonexistent path.
    const result = spawnSync(
      process.execPath,
      [
        "--preserve-symlinks",
        "--preserve-symlinks-main",
        cli,
        "test",
        "-c",
        "playwright.config.ts",
        "--workers=1",
      ],
      {
        cwd: import.meta.dirname,
        encoding: "utf8",
        timeout: 15000,
        env: {
          PATH: process.env.PATH,
          HOME: root,
          TMPDIR: root,
          CHROMIUM_PATH: join(root, "no-browser"),
          PRIORITY_3_BASE_URL: origin,
          OTIS_MERIDIAN_STAGE: "conflict",
          ...(evidence ? { OTIS_MERIDIAN_EVIDENCE: file } : {}),
        },
      },
    );
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    const output = /^Meridian evidence (.+)$/m.exec(result.stdout);
    assert.ok(output, result.stdout + result.stderr);
    const report = JSON.parse(readFileSync(join(output[1], "results.json"), "utf8"));
    assert.equal(report.stats.unexpected, 1);
    const [attempt] = report.suites[0].specs[0].tests[0].results;
    assert.match(
      attempt.error.message,
      /Meridian execution prohibited: no exclusive disposable launcher binding/,
    );
    assert.equal(
      attempt.attachments.some((item) => item.name === "video"),
      false,
    );
  });
}
