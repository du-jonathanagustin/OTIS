// Exercise the production key fragment only. Loading the surrounding module
// would also resolve React, session and transport imports.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";

const source = readFileSync(new URL("../../src/components/source-data.ts", import.meta.url), "utf8");
const declaration = source.match(/^export function sourceScopeKey\([^]*?^\}\n/m)?.[0];
assert.ok(declaration, "Missing production sourceScopeKey declaration");
// Refuse to evaluate anything beyond the reviewed declaration at OTIS 50975c1.
assert.equal(createHash("sha256").update(declaration).digest("hex"),
  "dd78df3a2d7fdf5f4282c6e39080c43092129a5a59ff369f141e4013c3a2521f");
const { sourceScopeKey } = await import(
  "data:text/javascript," + encodeURIComponent(stripTypeScriptTypes(declaration))
);

// Only the fields used in the scope fragment are supplied. No cache or API.
function profile() {
  return {
    user: {
      id: "synthetic-account",
      stationAssignment: {
        shipName: "Fictional station", commandIds: ["demo-meridian", "demo-tern"],
        department: "Exercise", watchStation: "Training",
        responsibilityIds: ["engineering", "operations"], includeUnassigned: true,
        revision: 1, source: "admin",
      },
    },
    settings: {
      messageScope: {
        allCommands: true, commandIds: [], includeUnassigned: true, responsibilityIds: [],
      },
    },
    stationAssignmentRequired: false,
  };
}

test("equivalent fresh profile objects produce equal scope fragments", () => {
  assert.deepEqual(sourceScopeKey(profile()), sourceScopeKey(profile()));
});

const differences = [
  ["station revision only", p => { p.user.stationAssignment.revision++; }],
  ["assigned commands", p => { p.user.stationAssignment.commandIds.pop(); }],
  ["assigned responsibilities", p => { p.user.stationAssignment.responsibilityIds.pop(); }],
  ["assigned unassigned-message visibility", p => { p.user.stationAssignment.includeUnassigned = false; }],
  ["station removal", p => { p.user.stationAssignment = null; }],
  ["assignment requirement", p => { p.stationAssignmentRequired = true; }],
  ["personal command selection", p => {
    p.settings.messageScope.allCommands = false;
    p.settings.messageScope.commandIds = ["demo-tern"];
  }],
  ["personal responsibility selection", p => {
    p.settings.messageScope.responsibilityIds = ["engineering"];
  }],
  ["personal unassigned-message visibility", p => { p.settings.messageScope.includeUnassigned = false; }],
];

for (const [label, change] of differences) {
  test("same account has a distinct scope fragment after changing " + label, () => {
    const before = profile();
    const after = profile();
    change(after);
    assert.equal(after.user.id, before.user.id);
    assert.notDeepEqual(sourceScopeKey(after), sourceScopeKey(before));
  });
}
