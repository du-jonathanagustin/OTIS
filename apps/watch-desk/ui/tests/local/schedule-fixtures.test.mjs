// Static fixture contracts only. No product modules, network, browser or clock.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const config = file => read("../../../../../backend/config/" + file);
const digest = body => "sha256:" + createHash("sha256").update(body).digest("hex");
const seeds = {
  "find-upcoming-events-and-review-gaps": [7, 7],
  "fit-week-calendar-to-screen": [12, 12],
  "inspect-message-records": [8, 8],
  "read-the-daily-ship-schedule": [11, 8],
  "save-unsent-acknowledgement-drafts": [1, 1],
  "select-multiple-ship-calendars": [5, 3],
  "toggle-zulu-and-local-time": [7, 7],
  "view-message-record-lifecycle": [1],
  "view-weekly-ship-schedule": [9, 7],
};
const seed = name => JSON.parse(read("../journey/fixtures/" + name + ".json"));

// These nine projections encode whole-second Zulu intervals and untimed reviews.
// This is not a general rule for point events or other review reasons.
function instant(value) {
  assert.match(value, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  const date = new Date(value);
  assert.ok(Number.isFinite(date.getTime()));
  assert.equal(date.toISOString(), value.replace("Z", ".000Z"));
  return date.getTime();
}

function checkProjection(name, data) {
  const [count, review] = seeds[name];
  const events = data.extracted_events;
  assert.equal(events.length, count);
  assert.equal(new Set(events.map(e => e.id)).size, count);
  const messages = new Map(data.message_records.map(r => [r.id, r]));
  assert.equal(messages.size, data.message_records.length);
  assert.deepEqual(events.filter(e => e.schedule_status === "needs_review").map(e => e.id),
    review ? [review] : []);
  for (const e of events) {
    const message = messages.get(e.message_record_events);
    assert.ok(message?.source_message_id, "event must reference its own seed's message");
    if (e.id === review) {
      assert.equal(e.start_at, undefined);
      assert.equal(e.end_at, undefined);
      assert.ok(e.review_reason);
    } else {
      assert.equal(e.schedule_status, "confirmed");
      assert.ok(instant(e.start_at) <= instant(e.end_at), "reversed interval");
    }
    for (const field of ["time_source_lines", "location_source_lines"]) {
      for (const n of JSON.parse(e[field] ?? "[]")) {
        assert.ok(Number.isInteger(n) && n > 0 && message.raw_text.split("\n")[n - 1]);
      }
    }
  }
  for (const revision of data.event_revisions ?? []) {
    const event = events.find(e => e.id === revision.extracted_event_revisions);
    assert.ok(event?.is_revised);
    assert.equal(revision.replacement_start_at, event.start_at);
    assert.equal(revision.replacement_end_at, event.end_at);
    if (revision.source_message_id) {
      assert.equal(revision.source_message_id, messages.get(event.message_record_events).source_message_id);
    }
  }
}

for (const name of Object.keys(seeds)) {
  test("message links, UTC bounds and untimed reviews in " + name, () => {
    checkProjection(name, seed(name));
  });
}

// Compare each known literal time citation to its seeded endpoints without
// interpreting free text as an operational message format.
const daily = "read-the-daily-ship-schedule";
const reader = "inspect-message-records";
const citations = [
  [1, "001", 3, "04 NOV 2026 0800–0830 UTC"],
  [2, "001", 4, "04 NOV 2026 0815–0900 UTC"],
  [3, "001", 5, "04 NOV 2026 1000–1015 UTC"],
  [4, "002", 2, "04 NOV 2026 1200 UTC to 06 NOV 2026 1800 UTC"],
  [5, "003", 2, "04 NOV 2026 2330 UTC to 05 NOV 2026 0130 UTC"],
  [6, "003", 3, "30 NOV 2026 2300 UTC to 01 DEC 2026 0200 UTC"],
  [7, "004", 2, "04 NOV 2026 1400–1530 UTC"],
  [9, "DST", 2, "08 MAR 2026 0630–0830 UTC"],
  [10, "DST", 3, "01 NOV 2026 0530–0730 UTC"],
  [11, "DST", 4, "01 NOV 2026 2330 UTC to 02 NOV 2026 0030 UTC"],
];

function display(value) {
  const [, year, month, day, hh, mm, ss] = /^(....)-(..)-(..)T(..):(..):(..)Z$/.exec(value);
  assert.equal(ss, "00");
  const months = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");
  return day + " " + months[Number(month) - 1] + " " + year + " " + hh + mm + " UTC";
}

function checkCitations(name, data) {
  for (const [id, suffix, line, text] of citations) {
    if (name === reader && suffix === "DST") continue;
    const e = data.extracted_events.find(row => row.id === id);
    const source = data.message_records.find(row => row.id === e.message_record_events);
    assert.equal(source.source_message_id, "FICTIONAL-MERIDIAN-" + suffix);
    assert.deepEqual(JSON.parse(e.time_source_lines), [line]);
    assert.ok(source.raw_text.split("\n")[line - 1].includes(text));
    const start = display(e.start_at);
    const end = display(e.end_at);
    const range = start.slice(0, 12) === end.slice(0, 12)
      ? start.slice(0, -4) + "–" + end.slice(12)
      : start + " to " + end;
    assert.equal(range, text);
  }
  const [revision] = data.event_revisions;
  assert.equal(revision.extracted_event_revisions, 7);
  const prior = data.message_records.find(r => r.source_message_id === "FICTIONAL-MERIDIAN-004");
  assert.equal(prior.raw_text.split("\n")[2],
    "Prior start: " + display(revision.prior_start_at) + "; prior end unavailable");
  assert.equal(revision.prior_end_at, undefined);
}

for (const name of [daily, reader]) {
  test("cited intervals and unknown prior end in " + name, () => checkCitations(name, seed(name)));
}

for (const [fault, mutate] of Object.entries({
  "orphan message": e => { e.message_record_events = 900; },
  "wrong linked record": e => { e.message_record_events = 2; },
  "reversed interval": e => { e.end_at = "2026-11-04T07:59:00Z"; },
  "invented minute": e => { e.end_at = "2026-11-04T08:31:00Z"; },
  "normalized invalid date": e => { e.start_at = "2026-02-30T08:00:00Z"; },
  "wrong source line": e => { e.time_source_lines = "[4]"; },
})) {
  test("reject " + fault, () => {
    const data = seed(daily);
    mutate(data.extracted_events[0]);
    assert.throws(() => {
      checkProjection(daily, data);
      checkCitations(daily, data);
    }, assert.AssertionError);
  });
}

test("receipt time cannot fill the unresolved Bravo watch", () => {
  const name = "select-multiple-ship-calendars";
  const data = seed(name);
  checkProjection(name, data);
  const e = data.extracted_events.find(row => row.id === 3);
  const message = data.message_records.find(r => r.id === e.message_record_events);
  assert.equal(message.received_at, "2026-11-04T05:00:00Z");
  e.start_at = message.received_at;
  assert.throws(() => checkProjection(name, data), assert.AssertionError);
});

// The demo catalog and priority sourceRouting are distinct attribution modes.
const routes = {
  meridian: ["demo-meridian"],
  corvina: ["demo-corvina"],
  tern: ["demo-tern"],
  halyard: ["demo-halyard"],
  shared: ["demo-halyard", "demo-tern"],
  unassigned: [],
  "recurring-radio": ["demo-halyard", "demo-tern"],
  "baseline-crypto": ["demo-meridian"],
};
const catalog = () => JSON.parse(config("watchdesk-demo.json"));

function checkCatalog(data) {
  const roster = data.commands.map(c => c.id);
  assert.equal(new Set(roster).size, roster.length);
  const bindings = new Map();
  assert.equal(data.fixtures.length, Object.keys(routes).length);
  for (const [name, ids] of Object.entries(routes)) {
    const entry = data.fixtures.find(f => f.file === name + ".txt");
    assert.ok(entry);
    assert.deepEqual([...entry.commandIds].sort(), ids);
    assert.ok(ids.every(id => roster.includes(id)));
    const lf = config("watchdesk-fixtures/" + name + ".txt").replaceAll("\r\n", "\n");
    const hashes = [digest(lf), digest(lf.replaceAll("\n", "\r\n"))];
    assert.deepEqual([...entry.bodyHashes].sort(), hashes.sort());
    for (const hash of hashes) {
      assert.ok(!bindings.has(hash));
      bindings.set(hash, ids);
    }
  }
  return bindings;
}

test("eight catalog bodies have unique LF and CRLF command bindings", () => {
  const bindings = checkCatalog(catalog());
  const body = config("watchdesk-fixtures/unassigned.txt");
  assert.match(body, /USS MERIDIAN/);
  assert.match(body, /USS HALYARD/);
  assert.deepEqual(bindings.get(digest(body)), []);
  assert.ok(!bindings.has(digest(body + "\n")));
  assert.ok(!bindings.has(digest("USS Meridian USS Halyard USNS Tern USS Corvina")));
});

for (const [name, ids] of [["unassigned", ["demo-meridian"]], ["shared", ["demo-tern"]]]) {
  test("reject altered command applicability for " + name, () => {
    const data = catalog();
    data.fixtures.find(f => f.file === name + ".txt").commandIds = ids;
    assert.throws(() => checkCatalog(data), assert.AssertionError);
  });
}

const priority = {
  1: ["original", "unknown-deadline", "unassigned", "unrelated"],
  2: ["amendment", "cancellation", "conflicting-amendment"],
};
const source = (group, name) => config("priority-" + group + "/" + name + ".txt");

test("seven priority bindings pin the revision, selected fact and lineage", () => {
  const intake = JSON.parse(config("priority-1/intake.json"));
  assert.equal(intake.revision, "priority-1-demo-v1");
  assert.deepEqual(intake.sourceRouting.commandIds, ["demo-meridian"]);
  assert.equal(intake.sourceRouting.policyId, "priority-1-authored-applicability-v1");
  assert.ok(!intake.demo_fixture_assignments);
  for (const [group, names] of Object.entries(priority)) {
    const manifest = JSON.parse(config("priority-" + group + "/sources.json"));
    assert.deepEqual(manifest.map(row => row.name).sort(), [...names].sort());
    for (const row of manifest) {
      assert.equal(row.file, row.name + ".txt");
      assert.equal(row.sourceKey, digest(source(group, row.name)) + "@" + intake.revision);
      assert.equal(row.logicalEventId, "meridian-2026-11-10:" +
        (group === "2" ? "original" : row.name));
      assert.equal(row.factId, ["unrelated", "cancellation"].includes(row.name) ? null : "a1");
    }
  }
});

test("the external POC is distinct from the separately authored P-01 training assignment", () => {
  const original = source(1, "original");
  const { people, localEvent } = JSON.parse(config("priority-3/personnel.json"));
  assert.match(original, /^POC\/LT EXAMPLE\/EXTERNAL COORDINATOR\/EXTERNAL UNIT\//m);
  assert.ok(!original.includes("P-01"));
  assert.deepEqual(localEvent.personIds, ["P-01"]);
  assert.equal(people.filter(p => p.id === "P-01").length, 1);
  assert.match(source(1, "unassigned"), /^COMPLAN\/MERIDIAN ENGINEERING\/A\/101000ZNOV2026\/101030ZNOV2026\//m);
  assert.match(source(1, "unknown-deadline"), /^COMPLAN\/MERIDIAN FOLLOWUP\/A\/-\/-\//m);
});

test("the amended window overlaps training, the original and unrelated windows do not", () => {
  const { localEvent } = JSON.parse(config("priority-3/personnel.json"));
  const utc = hhmm => instant("2026-11-10T" + hhmm.slice(0, 2) + ":" + hhmm.slice(2) + ":00Z");
  const start = instant(localEvent.interval.start);
  const end = instant(localEvent.interval.end);
  assert.equal(start, utc("1045"));
  assert.equal(end, utc("1115"));
  for (const [group, name, plan, from, to, minutes] of [
    [1, "original", "MERIDIAN COMMS", "0900", "0945", 0],
    [2, "amendment", "MERIDIAN COMMS", "1030", "1115", 30],
    [2, "amendment", "UNRELATED EVENING CHECK", "1400", "1430", 0],
  ]) {
    assert.ok(source(group, name).split("\n").some(line => line.startsWith(
      "COMPLAN/" + plan + "/A/10" + from + "ZNOV2026/10" + to + "ZNOV2026/")));
    const overlap = Math.min(end, utc(to)) - Math.max(start, utc(from));
    assert.equal(Math.max(0, overlap) / 60000, minutes);
  }
});

for (const name of ["view-weekly-ship-schedule", "toggle-zulu-and-local-time"]) {
  test("distinct UTC starts for the two transition watches in " + name, () => {
    const data = seed(name);
    for (const [id, label, time] of [[1, "First", "05:30"], [2, "Second", "06:30"]]) {
      const event = data.extracted_events.find(e => e.id === id);
      const message = data.message_records.find(r => r.id === event.message_record_events);
      assert.equal(message.raw_text.split("\n")[id], label + " watch 2026-11-01 " + time + " UTC; Bridge");
      assert.equal(event.start_at, "2026-11-01T" + time + ":00Z");
    }
  });
}

test("lifecycle briefing has a source start without a stated duration", () => {
  const data = seed("view-message-record-lifecycle");
  const [event] = data.extracted_events;
  const message = data.message_records.find(r => r.id === event.message_record_events);
  assert.equal(message.raw_text.split("\n")[1], "Briefing: 05 NOV 2026 0800 UTC; Wardroom");
  assert.equal(event.start_at, "2026-11-05T08:00:00Z");
});

test("unresolved inspection retains its original source without a fabricated time citation", () => {
  for (const name of [daily, reader]) {
    const data = seed(name);
    const inspection = data.extracted_events.find(e => e.id === 8);
    const message = data.message_records.find(r => r.id === inspection.message_record_events);
    assert.equal(message.source_message_id, "FICTIONAL-MERIDIAN-005");
    assert.match(message.raw_text, /Inspection pending coordination; schedule unresolved/);
    assert.deepEqual(JSON.parse(inspection.time_source_lines), []);
  }
});

test("reject a modified body added to the demo allowlist", () => {
  const data = catalog();
  const fixture = data.fixtures.find(f => f.file === "meridian.txt");
  fixture.bodyHashes.push(digest(config("watchdesk-fixtures/meridian.txt") + "\n"));
  assert.throws(() => checkCatalog(data), assert.AssertionError);
});
