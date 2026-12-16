import { test } from "node:test";
import assert from "node:assert/strict";
import { resources, simulate, simulatedGuardian } from "./lifecycle.model.mjs";

const actions = [
  "provision", "seed", "demo-login", "stage-conflict", "browser-login",
  "propose", "reject", "propose-again", "accept", "verify",
];
const video = {
  kind: "synthetic-video", bytes: 42, complete: true, sanitized: true,
  destination: "private-non-git", links: 0, exclusive: true,
};

function through(count) {
  const m = simulate();
  for (const action of actions.slice(0, count)) {
    const proof = m.issue(action);
    assert.equal(m.dispatch(proof), true);
    assert.equal(m.acknowledge(proof, "success"), true);
  }
  return m;
}

function release(m, keep) {
  const vm = m.live.vm;
  for (const key of resources)
    if (!["guardian", "exportDirectory", keep].includes(key)) delete m.live[key];
  return vm;
}

function denied(m, count = 0, unknown = false) {
  assert.equal(m.read().phase, "destroying");
  assert.equal(m.issue(actions[0]), false);
  assert.equal(m.dispatch(undefined), false);
  assert.equal(m.finishExport(video), false);
  assert.deepEqual(m.read(), {
    phase: "destroying", unknown, requests: actions.slice(0, count),
    events: ["revoke", "destroy-owned-vm"],
  });
}

test("one ordered history passes only after confirmed destruction", () => {
  const m = through(actions.length);
  assert.equal(m.read().phase, "exporting");
  assert.equal(m.finishExport(video), true);
  assert.equal(m.read().phase, "destroying");
  assert.equal(m.confirmDestroyed(release(m)), true);
  assert.deepEqual(m.read(), {
    phase: "passed", unknown: false, requests: actions,
    events: ["revoke", "buffer-synthetic-result", "destroy-owned-vm", "confirmed"],
  });
  assert.equal(m.issue("provision"), false);
});

for (const name of resources) {
  test(name + " missing before issue", () => {
    const m = simulate();
    delete m.live[name];
    assert.equal(m.issue("provision"), false);
    denied(m);
  });
  test(name + " replaced with same numeric ID between grant and use", () => {
    const m = through(6);
    const proof = m.issue("reject");
    m.live[name] = { ...m.live[name] };
    assert.equal(m.dispatch(proof), false);
    denied(m, 6);
  });
}

for (const [name, fake] of Object.entries({
  absent: () => undefined,
  copy: p => ({ ...p }),
  serialized: p => JSON.parse(JSON.stringify(p)),
  extra: p => ({ ...p, ready: true }),
  forged: p => ({ ...p, challenge: Symbol("challenge") }),
  stale: p => ({ ...p, sequence: -1 }),
  mismatched: p => ({ ...p, rust: p.jvm }),
  substituted: p => ({ ...p, action: "accept" }),
  extended: p => ({ ...p, expires: 100 }),
  foreign: () => simulate().issue("provision"),
})) {
  test(name + " evidence cannot authorize a request", () => {
    const m = simulate();
    assert.equal(m.dispatch(fake(m.issue("provision"))), false);
    denied(m);
  });
}

test("a consumed challenge cannot authorize the next operation", () => {
  const m = simulate();
  const p = m.issue("provision");
  m.dispatch(p);
  m.acknowledge(p, "success");
  m.issue("seed");
  assert.equal(m.dispatch(p), false);
  denied(m, 1);
});

test("duplicate dispatch fails without retrying the in-flight write", () => {
  const m = through(8);
  const p = m.issue("accept");
  m.dispatch(p);
  assert.equal(m.dispatch(p), false);
  denied(m, 9, true);
});

test("a changed owner before acknowledgment leaves the outcome unknown", () => {
  const m = through(8);
  const p = m.issue("accept");
  m.dispatch(p);
  delete m.live.cluster;
  assert.equal(m.acknowledge(p, "success"), false);
  denied(m, 9, true);
});

for (const ticks of [5, 6, -1, NaN]) {
  test("lease or clock violation at " + ticks, () => {
    const m = simulate();
    const p = m.issue("provision");
    m.advance(ticks);
    assert.equal(m.dispatch(p), false);
    denied(m);
  });
}

test("renewals cannot extend the absolute deadline", () => {
  const m = simulate();
  for (const action of actions.slice(0, 7)) {
    const p = m.issue(action);
    m.advance(4);
    assert.ok(m.dispatch(p));
    assert.ok(m.acknowledge(p, "success"));
  }
  const p = m.issue(actions[7]);
  m.advance(2);
  assert.equal(m.dispatch(p), false);
  assert.equal(m.read().phase, "unresolved");
  assert.deepEqual(m.read().requests, actions.slice(0, 7));
  assert.deepEqual(m.read().events, ["revoke", "destroy-owned-vm"]);
  assert.equal(m.issue(actions[7]), false);
});

for (const action of ["accept", "mail", "redirect", "extra-worker", "dns", "ipv6"]) {
  test("unexpected operation denied before use: " + action, () => {
    const m = simulate();
    assert.equal(m.issue(action), false);
    denied(m);
  });
}

test("unexpected listener invalidates the resource inventory", () => {
  const m = simulate();
  m.live.wildcard = {};
  m.issue("provision");
  denied(m);
});

for (const [i, action] of actions.entries()) {
  test("interruption before grant, after grant and in flight: " + action, () => {
    for (const boundary of ["ready", "issued", "sent"]) {
      const m = through(i);
      const vm = m.live.vm;
      if (boundary !== "ready") {
        const p = m.issue(action);
        if (boundary === "sent") m.dispatch(p);
      }
      m.interrupt();
      m.interrupt();
      denied(m, boundary === "sent" ? i + 1 : i, boundary === "sent");
      release(m);
      assert.equal(m.confirmDestroyed(vm), false);
      assert.equal(m.read().phase, "failed");
    }
  });
}

for (const [name, changes] of Object.entries({
  symlink: { links: 1 }, git: { destination: "git" }, overwrite: { exclusive: false },
  trace: { kind: "trace" }, secret: { cookie: "synthetic-marker" },
  unsafe: { sanitized: false }, partial: { complete: false }, empty: { bytes: 0 },
  oversized: { bytes: 1_000_001 }, fractional: { bytes: 1.5 },
})) {
  test("reject export without retaining input: " + name, () => {
    const m = through(actions.length);
    assert.equal(m.finishExport({ ...video, ...changes }), false);
    denied(m, actions.length);
  });
}

test("export directory substitution fails before buffering", () => {
  const m = through(actions.length);
  m.live.exportDirectory = {};
  assert.equal(m.finishExport(video), false);
  denied(m, actions.length);
});

test("interruption during export or destruction cancels success", () => {
  for (const buffered of [true, false]) {
    const m = through(actions.length);
    if (buffered) m.finishExport(video);
    m.interrupt();
    assert.equal(m.confirmDestroyed(release(m)), false);
    assert.equal(m.read().phase, "failed");
  }
});

for (const fault of ["wrong handle", "lingering store", "timeout", "guardian loss"]) {
  test("unverified teardown stays unresolved: " + fault, () => {
    const m = through(actions.length);
    m.finishExport(video);
    const vm = release(m, fault === "lingering store" ? "dataRoot" : undefined);
    if (fault === "timeout") m.advance(3);
    if (fault === "guardian loss") delete m.live.guardian;
    assert.equal(m.confirmDestroyed(fault === "wrong handle" ? { ...vm } : vm), false);
    assert.equal(m.confirmDestroyed(vm), false);
    assert.equal(m.read().phase, "unresolved");
    assert.equal(m.issue("provision"), false);
  });
}

test("an expired export cannot publish or extend the destruction deadline", () => {
  const m = through(actions.length);
  m.advance(3);
  assert.equal(m.finishExport(video), false);
  assert.equal(m.confirmDestroyed(release(m)), false);
  assert.deepEqual(m.read().events, ["revoke", "destroy-owned-vm"]);
  assert.equal(m.read().phase, "unresolved");
});

test("late acknowledgment cannot resolve a timed-out decision", () => {
  const m = through(8);
  const p = m.issue("accept");
  m.dispatch(p);
  m.advance(5);
  assert.equal(m.acknowledge(p, "success"), false);
  denied(m, 9, true);
  m.advance(3);
  assert.equal(m.read().phase, "unresolved");
});

test("a replaced VM cannot confirm its own cleanup after revocation", () => {
  const m = through(4);
  m.live.vm = { ...m.live.vm };
  m.advance(0);
  denied(m, 4);
  assert.equal(m.confirmDestroyed(release(m)), false);
  assert.equal(m.read().phase, "unresolved");
});

test("an export attempt during a write cannot bypass revocation", () => {
  const m = through(6);
  m.dispatch(m.issue("reject"));
  assert.equal(m.finishExport(video), false);
  denied(m, 7, true);
});

for (const result of [undefined, false, "failed", "unknown", { ok: true }]) {
  test("no inferred success from an acknowledgment with " + String(result), () => {
    const m = through(8);
    const p = m.issue("accept");
    assert.ok(m.dispatch(p));
    assert.equal(m.acknowledge(p, result), false);
    denied(m, 9, true);
  });
}

test("a transient socket swap revokes immediately even if the owner returns", () => {
  const m = through(4);
  const socket = m.live.proxySocket;
  m.live.proxySocket = { ...socket };
  m.live.proxySocket = socket;
  assert.equal(m.read().phase, "destroying");
  denied(m, 4);
});

test("loss of a worker interrupts an outstanding decision without polling", () => {
  const m = through(6);
  m.dispatch(m.issue("reject"));
  delete m.live.worker;
  denied(m, 7, true);
});

test("a clock jump past lease and cleanup cannot restart the grace period", () => {
  const m = through(6);
  m.dispatch(m.issue("reject"));
  m.advance(8);
  assert.equal(m.read().phase, "unresolved");
  assert.equal(m.read().unknown, true);
  m.confirmDestroyed(release(m));
  assert.equal(m.read().phase, "unresolved");
});

function lateRun() {
  const m = simulate();
  for (const [i, action] of actions.entries()) {
    const p = m.issue(action);
    m.advance(i < 9 ? 3 : 2);
    assert.ok(m.dispatch(p));
    assert.ok(m.acknowledge(p, "success"));
  }
  return m;
}

for (const buffered of [false, true]) {
  test("hard deadline also binds cleanup, buffered=" + buffered, () => {
    const m = lateRun();
    if (buffered) assert.ok(m.finishExport(video));
    m.advance(1);
    if (!buffered) assert.equal(m.finishExport(video), false);
    assert.equal(m.confirmDestroyed(release(m)), false);
    assert.equal(m.read().phase, "unresolved");
  });
}

for (const key of ["guardian", "exportDirectory", "dataRoot", "vm"]) {
  test("restoring " + key + " cannot conceal substitution during teardown", () => {
    const m = through(actions.length);
    assert.ok(m.finishExport(video));
    const original = m.live[key];
    m.live[key] = { ...original };
    m.live[key] = original;
    assert.equal(m.confirmDestroyed(release(m)), false);
    assert.equal(m.read().phase, "unresolved");
  });
}

test("a dynamic manifest cannot revoke and then overwrite the failure", () => {
  const m = through(actions.length);
  const dynamic = new Proxy(video, {
    ownKeys(target) {
      m.interrupt();
      return Reflect.ownKeys(target);
    },
  });
  assert.equal(m.finishExport(dynamic), false);
  denied(m, actions.length);
});

for (const stage of ["dispatch", "acknowledge", "finishExport"]) {
  test("unreadable evidence at " + stage + " revokes instead of throwing", () => {
    const exporting = stage === "finishExport";
    const m = through(exporting ? actions.length : 0);
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    if (!exporting) {
      const p = m.issue("provision");
      if (stage === "acknowledge") m.dispatch(p);
    }
    assert.equal(m[stage](proxy, "success"), false);
    const sent = stage === "acknowledge";
    denied(m, exporting ? actions.length : Number(sent), sent);
  });
}

test("the same guardian cannot overlap runs or reuse unresolved state", () => {
  const owner = simulatedGuardian();
  const m = owner.start();
  assert.equal(owner.start(), false);
  m.interrupt();
  assert.equal(owner.start(), false);
  m.advance(3);
  assert.equal(m.read().phase, "unresolved");
  assert.equal(owner.start(), false);
});

test("verified cleanup after a failed run allows a clean run with fresh identities", () => {
  const owner = simulatedGuardian();
  const m = owner.start();
  const p = m.issue("provision");
  m.interrupt();
  m.confirmDestroyed(release(m));
  assert.equal(m.read().phase, "failed");
  const next = owner.start();
  assert.ok(next);
  assert.notEqual(next.live.vm, p.vm);
  next.issue("provision");
  assert.equal(next.dispatch(p), false);
  denied(next);
});

test("a valid teardown can finish one tick before the absolute deadline", () => {
  const m = lateRun();
  assert.ok(m.finishExport(video));
  assert.ok(m.confirmDestroyed(release(m)));
  assert.equal(m.read().phase, "passed");
});

test("a late lease observation leaves only the remaining grace period", () => {
  const m = simulate();
  m.advance(7);
  denied(m);
  m.advance(1);
  assert.equal(m.read().phase, "unresolved");
});

test("an accessor cannot inject side effects into export validation", () => {
  const m = through(actions.length);
  let invoked = false;
  const input = { ...video, get bytes() { invoked = true; return 1; } };
  assert.equal(m.finishExport(input), false);
  assert.equal(invoked, false);
  denied(m, actions.length);
});

test("a saved VM handle cannot clear an unexplained replacement", () => {
  const owner = simulatedGuardian();
  const m = owner.start();
  const original = m.live.vm;
  m.live.vm = { ...original };
  release(m);
  assert.equal(m.confirmDestroyed(original), false);
  assert.equal(m.read().phase, "unresolved");
  assert.equal(owner.start(), false);
});

test("a stale success response cannot complete the next request", () => {
  const m = simulate();
  const first = m.issue("provision");
  assert.ok(m.dispatch(first));
  assert.ok(m.acknowledge(first, "success"));
  assert.ok(m.dispatch(m.issue("seed")));
  assert.equal(m.acknowledge(first, "success"), false);
  denied(m, 2, true);
});
