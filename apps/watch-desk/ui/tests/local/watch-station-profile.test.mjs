import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";

// Evaluate only the reviewed pure declarations, without React or transport imports.
async function declaration(file, name, digest) {
  const source = readFileSync(new URL("../../src/components/" + file, import.meta.url), "utf8");
  const body = source.match(new RegExp("^export function " + name + "\\([^]*?^\\}\\n", "m"))?.[0];
  assert.ok(body, name);
  assert.equal(createHash("sha256").update(body).digest("hex"), digest, name);
  const module = await import("data:text/javascript," + encodeURIComponent(stripTypeScriptTypes(body)));
  return module[name];
}

const isStationAssignment = await declaration(
  "session.tsx", "isStationAssignment",
  "d763ac8b2e13593af8e65f0dbec4b7a0df871096d8da68ddf57cacce42376ecc"
);
const sourceScopeKey = await declaration(
  "source-data.ts", "sourceScopeKey",
  "dd78df3a2d7fdf5f4282c6e39080c43092129a5a59ff369f141e4013c3a2521f"
);

const initial = {
  shipName: "Example", department: "Operations", watchStation: "Bridge",
  commandIds: ["a"], responsibilityIds: ["ops"], includeUnassigned: false,
  source: "admin", revision: 1,
};
const expanded = { ...initial, commandIds: ["a", "b"], revision: 2 };

// Only the fields read by sourceScopeKey. No session, cache or response ordering.
function profile(stationAssignment) {
  return {
    user: { id: "synthetic-viewer", stationAssignment },
    settings: { messageScope: {
      allCommands: true, commandIds: [], responsibilityIds: [], includeUnassigned: false,
    } },
    stationAssignmentRequired: true,
  };
}

test("same viewer and settings yield distinct fragments for A and A+B", () => {
  assert.equal(isStationAssignment(initial), true);
  assert.equal(isStationAssignment(expanded), true);
  assert.notDeepEqual(sourceScopeKey(profile(initial)), sourceScopeKey(profile(expanded)));
});

test("the assignment shape guard alone accepts an earlier valid revision after a newer one", () => {
  assert.equal(isStationAssignment(expanded), true);
  assert.equal(isStationAssignment(initial), true);
});

test("a fresh copy of the expanded assignment preserves the fragment", () => {
  assert.deepEqual(sourceScopeKey(profile(expanded)), sourceScopeKey(profile(structuredClone(expanded))));
});

for (const [label, change] of [
  ["missing revision", { revision: undefined }],
  ["string revision", { revision: "2" }],
  ["empty command list", { commandIds: [] }],
  ["blank added command", { commandIds: ["a", " "] }],
  ["empty responsibility list", { responsibilityIds: [] }],
]) {
  test("the assignment guard rejects " + label, () => {
    assert.equal(isStationAssignment({ ...expanded, ...change }), false);
  });
}
