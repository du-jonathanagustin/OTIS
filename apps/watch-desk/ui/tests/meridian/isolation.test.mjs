import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  calendarRead,
  calendarReturn,
  workerEvidence,
  amendmentKey,
  evidenceRoot,
  loopbackOrigin,
} from "./isolation.ts";

test("only explicit HTTP loopback origins with a non-default port are valid", () => {
  for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
    const origin = "http://" + host + ":18440";
    assert.equal(loopbackOrigin(origin + "/"), origin);
  }
});

test("missing origins, userinfo, nonlocal hosts and URL decorations fail closed", () => {
  for (const input of [
    undefined,
    "",
    "http://localhost",
    "http://localhost:80",
    "http://localhost:0",
    "http://localhost:65536",
    "https://localhost:18440",
    "http://localhost.example.invalid:18440",
    "http://127.0.0.2:18440",
    "http://2130706433:18440",
    "http://user@localhost:18440",
    "http://localhost:18440/?q=x",
    "http://localhost:18440/#a",
    "http://localhost:18440/x/..",
  ])
    assert.throws(() => loopbackOrigin(input));
});

test("evidence paths reject repositories, linked worktrees and symlinked descendants", () => {
  const parent = mkdtempSync(join(tmpdir(), "meridian-path-test-"));
  for (const kind of ["checkout", "worktree"]) {
    const root = join(parent, kind);
    const nested = join(root, "nested");
    mkdirSync(nested, { recursive: true });
    if (kind === "checkout") mkdirSync(join(root, ".git"));
    else writeFileSync(join(root, ".git"), "gitdir: ../fixture");
    const alias = join(parent, "alias-" + kind);
    symlinkSync(nested, alias);
    for (const path of [root, nested, alias])
      assert.throws(() => evidenceRoot(path), /outside Git/);
  }
  const first = evidenceRoot(parent);
  assert.equal(dirname(first), realpathSync(parent));
  assert.notEqual(evidenceRoot(parent), first);
});

test("the amendment is the exact pinned revision from the seven-source scenario", () => {
  assert.equal(
    amendmentKey(),
    "sha256:fca90b907a8366b75d546065dbfd1badc6de5f16807a6dc261c91cf0ef2d9039@priority-1-demo-v1",
  );
});

test("worker output cannot be inherited from an arbitrary path or redirected through a link", () => {
  const root = evidenceRoot();
  assert.equal(workerEvidence(root), root);
  assert.throws(() => workerEvidence(tmpdir()));
  const other = evidenceRoot();
  symlinkSync(other, join(root, "results"));
  assert.throws(() => workerEvidence(root), /Redirected/);
  symlinkSync(join(root, "absent"), join(other, "results.json"));
  assert.throws(() => workerEvidence(other), /Redirected/);
});

test("bare repositories and inherited Git destinations are rejected", () => {
  const parent = evidenceRoot();
  mkdirSync(join(parent, "objects"));
  mkdirSync(join(parent, "refs"));
  writeFileSync(join(parent, "HEAD"), "ref: refs/heads/fixture");
  assert.throws(() => evidenceRoot(parent), /outside Git/);
  assert.throws(() => workerEvidence(parent), /outside Git/);
});

test("timeline must cover the requested UTC day and ship without broadening scope", () => {
  const request = {
    dataset: "canonical",
    mode: "hybrid",
    query: "",
    from: "2026-11-10T00:00:00.000Z",
    to: "2026-11-11T00:00:00.000Z",
    filters: { commandIds: ["demo-halyard"], unassignedOnly: false, noCommands: false },
  };
  const matches = (body) => calendarRead(body, "2026-11-10", true, "halyard");
  assert.equal(matches(request), true);
  for (const change of [
    { dataset: "legacy" },
    { mode: undefined },
    { query: "other" },
    { filters: {} },
    { from: "2026-11-09T00:00:00Z" },
    { to: "2026-11-12T00:00:00Z" },
    { filters: { ...request.filters, commandIds: ["demo-meridian"] } },
    { filters: { ...request.filters, commandIds: ["demo-halyard", "demo-meridian"] } },
    { filters: { ...request.filters, unassignedOnly: true } },
  ])
    assert.equal(matches({ ...request, ...change }), false);
  assert.equal(calendarRead(request, "2026-11-11", true), false);
  assert.equal(
    calendarRead({ ...request, from: "2026-11-01T00:00:00Z" }, "2026-11-10", false),
    true,
  );
});

test("source evidence is same-origin with one exact amendment and the original Day return", () => {
  const origin = "http://127.0.0.1:18440";
  const key = amendmentKey();
  const back = "/calendar?date=2026-11-10&view=day&interval=60";
  const link = (returnTo = back) => "/messages?" + new URLSearchParams({ record: key, returnTo });
  assert.equal(calendarReturn(link(), origin, key), true);
  for (const href of [
    "http://localhost:18440" + link(),
    "http://user@127.0.0.1:18440" + link(),
    link() + "&record=other",
    link() + "&returnTo=/calendar",
    link(back.replace("10&", "11&")),
    link(back.replace("day", "week")),
    link("/calendar?view=day"),
    link(back + "&date=2026-11-12"),
  ])
    assert.equal(calendarReturn(href, origin, key), false);
  assert.equal(calendarReturn(link(), origin, "other"), false);
});
