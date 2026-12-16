import assert from "node:assert/strict";
import { test } from "node:test";
import { assertPrivateTextAbsent } from "../journey/private-text.ts";

const legacy = "Private legacy text\n  Preserve whitespace and unsent meaning.  ";
const markers = [
  legacy, "Private reviewer note", "Private manual email report",
  "CORRECTED AUTHORITY", "personal report withdrawn",
];
const clean = () => ({
  results: { messages: [{ subject: "Fictional watch" }], meta: {} },
  detail: { messages: [{ rawText: "Public\nwatch", drafts: [] }], meta: {} },
});

// Reproduce JSON transport without importing a browser or application module.
const roundTrip = value => JSON.parse(JSON.stringify(value));

function detected(shared, marker, scope) {
  const decoded = roundTrip(shared);
  assert.throws(() => assertPrivateTextAbsent(decoded, marker), {
    name: "Error", message: "Private marker found in shared " + scope,
  });
}

test("the serialized comparison misses the exact D14 multiline value", () => {
  const shared = clean();
  shared.detail.messages[0].rawText = legacy;
  assert.equal(JSON.stringify(shared).includes(legacy), false);
  assert.equal(roundTrip(shared).detail.messages[0].rawText, legacy);
  detected(shared, legacy, "detail");
});

for (const scope of ["results", "detail"]) {
  for (const [index, text] of markers.entries()) {
    test(scope + " detects D14 marker " + (index + 1) + " inside a longer value", () => {
      const shared = clean();
      shared[scope].messages.push({ nested: [null, 0, { note: "before " + text + " after" }] });
      detected(shared, text, scope);
    });
  }

  test(scope + " checks metadata including quotes, CRLF, tabs and backslashes", () => {
    const text = "Synthetic \"note\"\r\n\tC:\\example";
    const shared = clean();
    shared[scope].meta = { nested: [text] };
    detected(shared, text, scope);
  });

  test(scope + " checks decoded property names", () => {
    const shared = clean();
    shared[scope].meta[legacy] = true;
    detected(shared, legacy, scope);
  });
}

test("a structured payload string is decoded before checking its values", () => {
  const shared = clean();
  shared.detail.messages[0].structuredPayloadJson = JSON.stringify({ fields: [{ note: legacy }] });
  detected(shared, legacy, "detail");
});

test("malformed structured JSON cannot produce a clean result or echo the input", () => {
  const shared = clean();
  shared.detail.messages[0].structuredPayloadJson = "{" + legacy;
  assert.throws(() => assertPrivateTextAbsent(shared, legacy), {
    name: "Error", message: "Cannot check malformed structured payload in shared detail",
  });
});

test("clean shared reads pass without mutation", () => {
  const shared = clean();
  shared.detail.messages[0].structuredPayloadJson = JSON.stringify({ fields: [false, null, "public"] });
  const before = roundTrip(shared);
  for (const text of markers) assertPrivateTextAbsent(shared, text);
  assert.deepEqual(shared, before);
});

test("literal backslash-n and fragments in separate fields are not the multiline marker", () => {
  const shared = clean();
  shared.detail.messages[0].rawText = legacy.replace("\n", "\\n");
  shared.results.meta = { fragments: legacy.split("\n") };
  assertPrivateTextAbsent(roundTrip(shared), legacy);
});

test("empty markers cannot silently certify a payload", () => {
  assert.throws(() => assertPrivateTextAbsent(clean(), ""), /nonempty privacy marker/);
});
