// Test-only state machine. No adapters, timers, I/O or connection to Playwright.
// Object references stand in for kernel handles. Numeric labels can be reused.
import { types } from "node:util";

export const resources = Object.freeze([
  "guardian", "channel", "vm", "boot", "policy", "namespace", "mountTable",
  "proxy", "proxyWorker", "proxySocket", "rust", "rustSocket", "jvm",
  "searchSocket", "transportSocket", "cluster", "node", "dataRoot",
  "stateIndex", "custodyEndpoint", "custodyIndex", "publicationIndex",
  "aliasTarget", "model", "deployment", "scratch", "profile", "results",
  "exportDirectory", "coordinator", "worker",
]);

const steps = [
  "provision", "seed", "demo-login", "stage-conflict", "browser-login",
  "propose", "reject", "propose-again", "accept", "verify",
];

function exact(actual, expected) {
  if (!actual || typeof actual !== "object" ||
      Object.getPrototypeOf(actual) !== Object.prototype) return false;
  const keys = Reflect.ownKeys(actual);
  return keys.length === Object.keys(expected).length &&
    keys.every(key => Object.hasOwn(expected, key) &&
      Object.getOwnPropertyDescriptor(actual, key).value === expected[key]);
}

// Only a fixed synthetic manifest is modeled. No file contents are accepted.
const exportPolicy = {
  destination: "private-non-git", links: 0, exclusive: true, sanitized: true,
  complete: true, kind: "synthetic-video",
};

// Reusing a simulated guardian models a second invocation in the same world.
export function simulatedGuardian() {
  let current;
  return {
    start() {
      if (current && !["passed", "failed"].includes(current.read().phase))
        return false;
      current = simulate();
      return current;
    },
  };
}

export function simulate() {
  const owned = Object.fromEntries(resources.map((name, id) =>
    [name, Object.freeze({ id })]));
  const inventory = { ...owned };
  const run = Symbol("run");
  const requests = [];
  const events = [];
  let phase = "ready";
  let now = 0;
  let lease = 5;
  let pending;
  let eligible = false;
  let unknown = false;
  let cleanupDeadline;
  const deadline = 30;
  const active = () => ["ready", "issued", "sent"].includes(phase);
  const intact = () => exact(inventory, owned);
  const terminal = () => ["passed", "failed", "unresolved"].includes(phase);

  // Mutations simulate supervisor notifications, including change-then-restore
  // between checks. Only guest removals during destruction are expected.
  let uncertain = false;
  function changed() {
    if (terminal()) return;
    // A later empty inventory cannot account for a displaced resource.
    uncertain = true;
    interrupt();
  }

  const live = new Proxy(inventory, {
    defineProperty(target, key, descriptor) {
      changed();
      return Reflect.defineProperty(target, key, descriptor);
    },
    deleteProperty(target, key) {
      if (phase !== "destroying" || key === "guardian" || key === "exportDirectory")
        changed();
      return Reflect.deleteProperty(target, key);
    },
    setPrototypeOf() {
      changed();
      return false;
    },
  });

  function revoke() {
    events.push("revoke");
    pending = undefined;
    // A delayed clock observation cannot buy another grace period.
    cleanupDeadline = Math.min(deadline, Math.min(now, lease) + 3);
  }

  function destroy() {
    events.push("destroy-owned-vm");
    phase = "destroying";
  }

  function interrupt() {
    if (terminal()) return false;
    eligible = false;
    if (phase === "sent") unknown = true;
    if (active()) revoke();
    if (phase !== "destroying") destroy();
    return false;
  }

  function advance(ticks) {
    if (terminal()) return;
    if (!Number.isSafeInteger(ticks) || ticks < 0) return interrupt();
    now += ticks;
    if (active() && (now >= lease || now >= deadline || !intact())) interrupt();
    if (cleanupDeadline !== undefined && now >= cleanupDeadline) {
      interrupt();
      phase = "unresolved";
    }
  }

  function issue(action) {
    if (phase !== "ready" || !intact() || action !== steps[requests.length])
      return interrupt();
    phase = "issued";
    pending = Object.freeze({
      run, sequence: requests.length, action, challenge: Symbol("challenge"),
      expires: Math.min(lease, deadline), ...owned,
    });
    return pending;
  }

  function dispatch(proof) {
    // Simulate a second check at the point of use, after issue().
    if (phase !== "issued" || !intact() || proof !== pending ||
        now >= pending.expires) return interrupt();
    requests.push(pending.action);
    phase = "sent";
    return true;
  }

  function acknowledge(proof, result) {
    if (phase !== "sent" || !intact() || proof !== pending || result !== "success")
      return interrupt();
    pending = undefined;
    lease = Math.min(deadline, now + 5);
    if (requests.length === steps.length) {
      revoke();
      phase = "exporting";
    } else phase = "ready";
    return true;
  }

  function finishExport(manifest) {
    // Reject traps before reflection so validation cannot reenter the model.
    if (phase !== "exporting" || !intact() || !manifest ||
        typeof manifest !== "object" || types.isProxy(manifest)) return interrupt();
    const size = Object.getOwnPropertyDescriptor(manifest, "bytes")?.value;
    if (!Number.isSafeInteger(size) ||
        size < 1 || size > 1_000_000 ||
        !exact(manifest, { ...exportPolicy, bytes: size })) return interrupt();
    events.push("buffer-synthetic-result");
    eligible = true;
    destroy();
    return true;
  }

  function confirmDestroyed(handle) {
    if (phase !== "destroying") return interrupt();
    // Only the host guardian and its pinned evidence directory survive.
    if (uncertain || handle !== owned.vm || !exact(inventory, {
      guardian: owned.guardian, exportDirectory: owned.exportDirectory,
    })) {
      phase = "unresolved";
      return false;
    }
    events.push("confirmed");
    phase = eligible ? "passed" : "failed";
    return eligible;
  }

  return Object.freeze({
    live, advance, issue, dispatch, acknowledge, interrupt, finishExport,
    confirmDestroyed,
    read: () => ({ phase, unknown, requests: [...requests], events: [...events] }),
  });
}
