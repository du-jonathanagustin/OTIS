// Synthetic generation inputs only. Import the same pure functions as the modal.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  blankPreparation,
  formatPreparation,
  validatePreparation,
} from "../../src/components/preparation-format.ts";

const complete = Object.freeze({
  ...blankPreparation,
  outgoing: "FICTIONAL DESK",
  authority: "FICTIONAL OPS",
  letter: "A",
  type: "OPTASK COMMS",
  originator: "FICTIONAL SOURCE",
  dtg: "041230ZNOV2026",
  serial: "007",
  family: "ACTAGCY",
  response: "ACK",
  confirmed: true,
});

for (const [family, response] of [["ACTAGCY", "ACK"], ["ICVALID", "VALID"]]) {
  test("D15 complete reference generates only " + family, () => {
    const fields = { ...complete, family, response };
    assert.deepEqual(validatePreparation(fields), {});
    assert.equal(formatPreparation(fields), [
      "MSGID/AKNLDG/FICTIONAL DESK//",
      "REF/A/OPTASK COMMS/FICTIONAL SOURCE/041230ZNOV2026/007//",
      family + "/FICTIONAL OPS/" + response + "/A//",
    ].join("\n"));
  });
}

// The empty dropdown clears both fields. Removing only the response code
// separately isolates the validator's response check from family selection.
const cases = [
  ["unselected dropdown", { family: "", response: "" }, ["family", "response"]],
  ["missing response code", { response: "" }, ["response"]],
  ["response from the other family", { response: "VALID" }, ["response"]],
  ["missing reference letter", { letter: "" }, ["letter"]],
  ["missing source type", { type: "" }, ["type"]],
  ["missing source originator", { originator: "" }, ["originator"]],
  ["missing source issue minute", { dtg: "" }, ["dtg"]],
  ["invalid source calendar date", { dtg: "311230ZNOV2026" }, ["dtg"]],
  ["missing responding authority", { authority: "" }, ["authority"]],
  ["missing outgoing command", { outgoing: "" }, ["outgoing"]],
  ["absent confirmation", { confirmed: false }, ["confirmed"]],
];

for (const [reason, changes, expected] of cases) {
  test("D15 blocks generation for " + reason, () => {
    assert.deepEqual(validatePreparation(complete), {});
    const fields = { ...complete, ...changes };
    const errors = validatePreparation(fields);
    assert.deepEqual(Object.keys(errors).sort(), expected);
    for (const field of expected) assert.ok(errors[field].trim());
    assert.throws(() => formatPreparation(fields), /Invalid preparation/);
  });
}
