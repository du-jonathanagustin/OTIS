// Test-only expectations for selected canonical Rust JSON fields at 50975c1.
// No application imports, I/O, live requests or protobuf decoder.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

const raw = "Fictional watch\n";
const hash = text => "sha256:" + createHash("sha256").update(text).digest("hex");
const id = hash(raw);
const key = id + "@r1";
const other = id + "@r2";
const from = "2026-11-04T00:00:00Z";
const to = "2026-11-05T00:00:00Z";
const marker = "Synthetic private note";
const object = v => !!v && typeof v === "object" && !Array.isArray(v);
const canonical = /^sha256:[a-f0-9]{64}@[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function sample(op) {
  const request = { dataset: "canonical" };
  const record = { sourceMessageId: key, subject: "Fictional watch", rawText: "" };
  const meta = { dataset: "canonical" };
  if (op === "detail") {
    request.key = key;
    meta.messageKey = key;
    meta.evidenceState = "available";
    record.rawText = raw;
    record.structuredPayloadJson = JSON.stringify({ id, revision: "r1" });
  } else if (op === "timeline") {
    Object.assign(request, { from, to, mode: "hybrid", query: "watch", filters: {} });
    const fact = { messageKey: key, reviewRequired: true, confirmation: "unvalidated" };
    Object.assign(meta, {
      from, to, windowLimited: false, currentEvents: [],
      timelineItems: [{ ...fact, factId: "a1", kind: "point", at: from }],
      reviewItems: [{ ...fact, factId: "a2", kind: "unresolved" }],
    });
  } else {
    const browse = op === "list";
    Object.assign(request, {
      query: browse ? "" : "watch", mode: "hybrid", filters: {},
      sort: browse ? "issued_desc" : "relevance",
    });
    Object.assign(meta, {
      messageHeaders: { [key]: {} }, page: 1, pageSize: 20,
      totalRelation: "eq", totalRecords: 1, totalPages: 1,
      countScope: browse ? "records" : "ranked_matches",
    });
    if (!browse) meta.windowLimited = false;
  }
  return { op, request, status: 200, body: { messages: [record], meta } };
}

// Partial engine state is injected separately, never inferred from a made-up
// HTTP field. Only an independent engine observation could supply it.
function check({ op, request, status, body, engine }) {
  assert.ok(object(body), "response object");
  if (engine?.timed_out || engine?._shards?.failed > 0)
    assert.ok(status >= 400, "partial engine read succeeded");
  if (status !== 200) {
    assert.ok(status >= 400 && typeof body.code === "string" &&
      typeof body.message === "string", "error envelope");
    return "failure";
  }
  const { messages, meta } = body;
  assert.ok(Array.isArray(messages) && object(meta), "success envelope");
  assert.equal(meta.dataset, request.dataset, "dataset");
  assert.ok(!JSON.stringify(body).includes(marker), "private literal");
  const keys = new Set();
  for (const row of messages) {
    assert.ok(object(row) && typeof row.sourceMessageId === "string" &&
      canonical.test(row.sourceMessageId), "canonical key");
    assert.ok(row.drafts === undefined ||
      (Array.isArray(row.drafts) && !row.drafts.length), "shared drafts");
    keys.add(row.sourceMessageId);
  }
  if (op === "detail") {
    assert.equal(messages.length, 1, "detail cardinality");
    const [row] = messages;
    assert.equal(row.sourceMessageId, request.key, "selected record");
    assert.equal(meta.messageKey, request.key, "detail metadata");
    assert.equal(typeof row.structuredPayloadJson, "string", "structured field");
    const core = JSON.parse(row.structuredPayloadJson);
    assert.ok(object(core) && typeof core.id === "string" &&
      typeof core.revision === "string", "structured identity");
    assert.equal(core.id + "@" + core.revision, request.key, "embedded revision");
    if (meta.evidenceState === "available") {
      assert.equal(typeof row.rawText, "string", "raw body");
      assert.equal(hash(row.rawText), core.id, "preserved bytes");
    } else assert.equal(meta.evidenceState, "pending", "evidence state");
    return "detail";
  }
  if (op === "timeline") {
    assert.ok(Array.isArray(meta.timelineItems) && Array.isArray(meta.reviewItems) &&
      Array.isArray(meta.currentEvents), "timeline arrays");
    for (const bound of ["from", "to"])
      assert.equal(Date.parse(meta[bound]), Date.parse(request[bound]), "window");
    assert.ok(messages.length <= 100, "message bound");
    assert.ok(meta.timelineItems.length + meta.reviewItems.length <= 2048, "fact bound");
    for (const fact of meta.reviewItems)
      assert.ok(object(fact) && keys.has(fact.messageKey), "review parent revision");
    for (const fact of meta.timelineItems) {
      assert.ok(object(fact) && keys.has(fact.messageKey), "timeline parent revision");
      const a = Date.parse(request.from), b = Date.parse(request.to);
      if (fact.kind === "point") {
        const at = Date.parse(fact.at);
        assert.ok(a <= at && at < b && fact.end == null, "point");
      } else {
        const start = Date.parse(fact.start), end = Date.parse(fact.end);
        assert.ok(fact.kind === "interval" && start < end && start < b && end > a,
          "interval");
      }
    }
    assert.equal(typeof meta.windowLimited, "boolean", "limit flag");
    return meta.windowLimited ? "limited" : "timeline";
  }
  assert.ok(op === "list" || op === "search");
  assert.ok(messages.length <= 20, "page bound");
  assert.equal(meta.countScope, op === "list" ? "records" : "ranked_matches", "count scope");
  assert.ok(messages.every(row => row.rawText === undefined || row.rawText === ""), "raw content on card");
  assert.equal(meta.pageSize, 20, "page size");
  assert.ok(object(meta.messageHeaders), "headers");
  assert.deepEqual(Object.keys(meta.messageHeaders).sort(), [...keys].sort(), "header revisions");
  for (const header of Object.values(meta.messageHeaders))
    assert.ok(object(header) && Object.keys(header).every(k =>
      ["type", "issuedAt", "originator"].includes(k) && typeof header[k] === "string"),
      "metadata only");
  assert.ok(meta.totalRelation === "eq" || meta.totalRelation === "gte", "count relation");
  assert.ok(Number.isSafeInteger(meta.totalRecords) &&
    meta.totalRecords >= messages.length, "record count");
  if (meta.totalRelation === "eq") {
    assert.equal(meta.totalPages, Math.max(1, Math.ceil(meta.totalRecords / 20)), "exact pages");
  }
  if (op === "search") assert.equal(typeof meta.windowLimited, "boolean", "limit flag");
  return meta.windowLimited ? "limited" : "page";
}

for (const [op, expected] of Object.entries({
  list: "page", search: "page", timeline: "timeline", detail: "detail",
})) {
  test(op + " accepts the canonical control", () => assert.equal(check(sample(op)), expected));
}

// Each negative case first checks its unmodified control, then the precise reason.
function reject(op, reason, change) {
  test(op + " rejects " + reason, () => {
    const input = sample(op);
    check(input);
    change(input, input.body.meta, input.body.messages[0]);
    assert.throws(() => check(input), error =>
      error instanceof assert.AssertionError && error.message.startsWith(reason));
  });
}

reject("list", "response object", r => { r.body = []; });
reject("list", "success envelope", r => { r.body.messages = null; });
reject("list", "error envelope", r => { r.status = 503; r.body = {}; });
reject("list", "canonical key", (_, m, row) => { row.sourceMessageId = "fixture-1"; });
reject("list", "page bound", (r, m, row) => { r.body.messages = Array(21).fill(row); });
reject("list", "record count", (_, m) => { m.totalRecords = 0; });
reject("list", "exact pages", r => {
  r.body.messages = [];
  Object.assign(r.body.meta, { messageHeaders: {}, totalRecords: 0, totalPages: 0 });
});
reject("search", "header revisions", (_, m) => { m.messageHeaders = { [other]: {} }; });
reject("search", "metadata only", (_, m) => { m.messageHeaders[key].rawText = raw; });
reject("search", "count scope", (_, m) => { m.countScope = "records"; });
reject("search", "shared drafts", (_, m, row) => { row.drafts = [{ text: "private" }]; });
reject("detail", "private literal", (_, m) => { m.note = marker; });
reject("detail", "detail cardinality", r => { r.body.messages = []; });
reject("detail", "dataset", (_, m) => { m.dataset = "legacy"; });
reject("detail", "selected record", (_, m, row) => { row.sourceMessageId = other; });
reject("detail", "detail metadata", (_, m) => { m.messageKey = other; });
reject("detail", "embedded revision", (_, m, row) => {
  row.structuredPayloadJson = JSON.stringify({ id, revision: "r2" });
});
reject("detail", "preserved bytes", (_, m, row) => { row.rawText = raw.trim(); });
reject("timeline", "timeline arrays", (_, m) => { delete m.reviewItems; });
reject("timeline", "window", (_, m) => { m.to = from; });
reject("timeline", "timeline parent revision", (_, m) => { m.timelineItems[0].messageKey = other; });
reject("timeline", "review parent revision", (_, m) => { m.reviewItems[0].messageKey = other; });
reject("timeline", "limit flag", (_, m) => { delete m.windowLimited; });
reject("timeline", "point", (_, m) => { m.timelineItems[0].at = to; });
reject("timeline", "interval", (_, m) => {
  m.timelineItems[0] = { messageKey: key, kind: "interval", start: to, end: from };
});
reject("timeline", "message bound", (r, m, row) => { r.body.messages = Array(101).fill(row); });
reject("timeline", "fact bound", (_, m) => { m.reviewItems = Array(2048).fill(m.reviewItems[0]); });

for (const op of ["search", "timeline"]) {
  test(op + " preserves explicit truncation as limited success", () => {
    const r = sample(op);
    r.body.meta.windowLimited = true;
    assert.equal(check(r), "limited");
  });
}

for (const engine of [{ timed_out: true }, { _shards: { failed: 1 } }]) {
  test("incomplete engine read cannot prove recovery " + JSON.stringify(engine), () => {
    const r = sample("timeline");
    r.engine = engine;
    assert.throws(() => check(r), /partial engine read succeeded/);
    r.status = 503;
    r.body = { code: "unavailable", message: "Controlled outage" };
    assert.equal(check(r), "failure");
  });
}

test("zero results on one exact page is a successful list", () => {
  const r = sample("list");
  r.body.messages = [];
  Object.assign(r.body.meta, { messageHeaders: {}, totalRecords: 0 });
  assert.equal(check(r), "page");
});

test("pending evidence is distinct from a failed detail read", () => {
  const r = sample("detail");
  r.body.messages[0].rawText = "";
  r.body.meta.evidenceState = "pending";
  assert.equal(check(r), "detail");
});

reject("detail", "structured field", (_, m, row) => { delete row.structuredPayloadJson; });
reject("detail", "structured identity", (_, m, row) => { row.structuredPayloadJson = "null"; });
reject("detail", "canonical key", (_, m, row) => { row.sourceMessageId = id + "@"; });
reject("search", "headers", (_, m) => { delete m.messageHeaders; });
reject("list", "count relation", (_, m) => { delete m.totalRelation; });
reject("list", "raw content on card", (_, m, row) => { row.rawText = raw; });

test("invalid JSON in the structured record cannot prove revision identity", () => {
  const r = sample("detail");
  r.body.messages[0].structuredPayloadJson = "{";
  assert.throws(() => check(r), SyntaxError);
});

test("two revisions can coexist on a page with distinct headers", () => {
  const r = sample("list");
  r.body.messages.push({ sourceMessageId: other });
  r.body.meta.messageHeaders[other] = { type: "OPTASK COMMS" };
  r.body.meta.totalRecords = 2;
  assert.equal(check(r), "page");
});

test("a coherent other revision is valid only for its own detail request", () => {
  const r = sample("detail");
  const [row] = r.body.messages;
  row.sourceMessageId = other;
  row.structuredPayloadJson = JSON.stringify({ id, revision: "r2" });
  r.body.meta.messageKey = other;
  assert.throws(() => check(r), /selected record/);
  r.request.key = other;
  assert.equal(check(r), "detail");
});

test("a successful empty timeline differs from missing arrays or an outage", () => {
  const r = sample("timeline");
  r.body.messages = [];
  r.body.meta.timelineItems = [];
  r.body.meta.reviewItems = [];
  assert.equal(check(r), "timeline");
});
