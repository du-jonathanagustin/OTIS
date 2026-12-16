import assert from "node:assert/strict";
import { test } from "node:test";
import { effectiveShips, selectedShipFilters } from "../../src/components/ship-calendars.ts";

// Calendar inputs only. Neither shared settings nor URL selections grant station access.
const defaults = { defaultShips: ["unit:a"], commandIds: ["b"] };

test("absent ships uses default ships before configured commands", () => {
  assert.deepEqual(selectedShipFilters(effectiveShips(null, defaults)), {
    commandIds: ["a"], unassignedOnly: false, noCommands: false,
  });
});

test("configured commands apply when default ships are empty", () => {
  assert.deepEqual(selectedShipFilters(effectiveShips(null, { defaultShips: [], commandIds: ["b"] })), {
    commandIds: ["b"], unassignedOnly: false, noCommands: false,
  });
});

test("absent ships and empty settings add no command restriction", () => {
  assert.deepEqual(selectedShipFilters(effectiveShips(null, { defaultShips: [], commandIds: [] })), {});
});

test("explicit all bypasses a narrow default", () => {
  assert.deepEqual(selectedShipFilters(effectiveShips("all", defaults)), {});
});

test("explicit command stays narrow when shared defaults expand", () => {
  for (const defaultShips of [["unit:a"], ["unit:a", "unit:b"]]) {
    assert.deepEqual(selectedShipFilters(effectiveShips('["unit:a"]', { ...defaults, defaultShips })), {
      commandIds: ["a"], unassignedOnly: false, noCommands: false,
    });
  }
});

test("mixed selection carries both the command and unassigned flag", () => {
  assert.deepEqual(selectedShipFilters(effectiveShips('["unit:b","unassigned:"]', defaults)), {
    commandIds: ["b"], unassignedOnly: true, noCommands: false,
  });
});

test("unassigned alone differs from an unrestricted filter", () => {
  assert.deepEqual(selectedShipFilters(effectiveShips('["unassigned:"]', defaults)), {
    commandIds: [], unassignedOnly: true, noCommands: false,
  });
});

for (const selection of ["[]", "malformed"]) {
  test(`selection ${selection} sets noCommands instead of falling back to defaults`, () => {
    assert.deepEqual(selectedShipFilters(effectiveShips(selection, defaults)), {
      commandIds: [], unassignedOnly: false, noCommands: true,
    });
  });
}
