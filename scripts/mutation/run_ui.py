#!/usr/bin/env python3
"""Batch independent, single-decision UI mutations using the project's Bun hooks."""
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
import argparse
import json
import os
from pathlib import Path
import re

from run import execute, suites


PROBES = """
const plan = JSON.parse(process.env.OTIS_PLAN || "null");
let index = 0;
let active = 0;
let current = 0;
let seen = new Set();
globalThis.__otis_decision = (id, value) => {
    if (!plan && !seen.has(id)) {
        seen.add(id);
        console.log("COVER:" + current + ":" + id);
    }
    if (id !== active) return value;
    if (!seen.has(id)) {
        seen.add(id);
        console.log("HIT:" + current + ":" + id);
    }
    return !value;
};
const wrapTest = (register) => (name, body, ...options) => {
    const key = ++index;
    for (const id of plan ? (plan[key] || []) : [0]) {
        register("OTIS_" + key + "_" + id + " " + name, async () => {
            current = key;
            active = id;
            seen.clear();
            try {
                await body();
            } finally {
                active = 0;
                current = 0;
                seen.clear();
            }
        }, ...options);
    }
};
globalThis.__otis_wrap = (register) => Object.assign(wrapTest(register), {
    serial: wrapTest(register.serial),
});
"""


def wrapper(match):
    declarations = match.group(1)
    name = re.search(r"\b(test|it)\b", declarations).group()
    renamed = re.sub(rf"\b{name}\b", name + " as otisRegister", declarations)
    return (f'import {{{renamed}}} from "bun:test";\n'
            f'const {name} = globalThis.__otis_wrap(otisRegister);')


def instrument(root, tests):
    (root / "coverage.js").write_text(PROBES)
    for name, cwd, _ in tests:
        path = cwd / name
        original = path.read_text()
        if "globalThis.__otis_wrap" in original:
            continue
        edited, n = re.subn(r'import \{([^{}]+)\} from "bun:test";', wrapper, original)
        if n != 1:
            raise ValueError(name)
        path.write_text(edited)


def baseline(test, env):
    for _ in range(2):
        status, log, _ = execute(test, 0, 90, env)
        if status == "passed":
            break
    if status != "passed":
        raise RuntimeError(f"{test[0]}: {log[-850:]}")
    durations = {}
    for key, ms in re.findall(r"\(pass\).*?OTIS_(\d+)_0 .*?\[([\d.]+)ms\]", log):
        durations[int(key)] = float(ms)
    hits = set((int(key), int(ident)) for key, ident in re.findall(r"COVER:(\d+):(\d+)", log))
    return hits, durations, log.count("(pass)")


def batch(suite, group, env):
    plan = defaultdict(list)
    for key, ident in group:
        plan[key].append(ident)
    status, log, _ = execute(suite, 0, 90, dict(env, OTIS_PLAN=json.dumps(plan)))
    hits = {(int(k), int(i)) for k, i in re.findall(r"HIT:(\d+):(\d+)", log)}
    results = {(int(k), int(i)): result for result, k, i in
               re.findall(r"\((pass|fail)\).*?OTIS_(\d+)_(\d+) ", log)}
    for pair in group:
        if pair not in hits:
            results[pair] = "miss"
        elif pair not in results:
            results[pair] = "timeout" if status == "timeout" else "error"
    return results


def campaign(root, jobs):
    tests = {t[0]: t for t in suites(root, "ui", None)}
    env = {k: os.environ[k] for k in ["HOME", "PATH", "LANG", "TZ"] if k in os.environ}
    manifest = {m["id"]: m for m in json.loads((root / "mutants.json").read_text())}
    instrument(root, tests.values())
    candidates = defaultdict(list)
    imports = set()
    total = 0
    with ThreadPoolExecutor(jobs) as pool:
        baselines = {pool.submit(baseline, t, env): name for name, t in tests.items()}
        for job in as_completed(baselines):
            hits, costs, count = job.result()
            total += count
            for key, ident in hits:
                if key:
                    candidates[ident].append((costs.get(key, 999), baselines[job], key))
                else:
                    imports.add(ident)
    for rows in candidates.values():
        rows.sort(reverse=True)
    print(total, "baseline tests,", len(candidates), "in-test probes,", len(imports),
          "outside test bodies", flush=True)
    (root / "coverage.json").write_text(json.dumps(candidates))
    (root / "outside.json").write_text(json.dumps(sorted(imports)))
    attempts = Counter()
    counts = Counter()
    unresolved = set()
    with (root / "results.jsonl").open("w") as out, ThreadPoolExecutor(jobs) as pool:
        def finish(ident, status, **details):
            result = dict(manifest.pop(ident), status=status, attempts=attempts[ident], **details)
            print(json.dumps(result), file=out, flush=True)
            counts[status] += 1
        while manifest:
            groups = defaultdict(list)
            for ident in list(manifest):
                if not candidates[ident]:
                    status = "survived" if attempts[ident] else "uncovered"
                    if ident in imports or ident in unresolved:
                        status = "recheck"
                    finish(ident, status)
                    continue
                # Try the cheapest covering case first. For surviving probes, group
                # the remaining cases by file so each Bun startup does more work.
                limit = 1 if not attempts[ident] else 12
                for _ in range(min(limit, len(candidates[ident]))):
                    _, name, key = candidates[ident].pop()
                    groups[name].append((key, ident))
                    attempts[ident] += 1
            pending = {}
            for name in sorted(groups, key=lambda n: -len(groups[n])):
                group = groups[name]
                for i in range(0, len(group), 32):
                    chunk = group[i:i + 32]
                    pending[pool.submit(batch, tests[name], chunk, env)] = name, chunk
            for job in as_completed(pending):
                name, pairs = pending[job]
                results = job.result()
                for key, ident in pairs:
                    if ident not in manifest:
                        continue  # Another covering test already killed this mutant.
                    result = results[key, ident]
                    if result == "fail":
                        finish(ident, "killed", suite=name, test=key)
                    elif result != "pass":
                        unresolved.add(ident)
                print(len(manifest), "remaining", dict(counts), name, flush=True)
    print("Total", dict(counts), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scratch", type=Path)
    parser.add_argument("--jobs", type=int, default=3)
    options = parser.parse_args()
    campaign(options.scratch.resolve(), options.jobs)
