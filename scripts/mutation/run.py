#!/usr/bin/env python3
"""Run one switched mutant at a time, using clean subprocesses and covering suites."""
import argparse
from collections import defaultdict, Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import tempfile
import time


def suites(root, mode, target):
    if mode == "rust":
        with (root / "cargo.jsonl").open() as log:
            for record in map(json.loads, log):
                if not record.get("executable") or not record["profile"]["test"]:
                    continue
                src = Path(record["target"]["src_path"])
                crate = root / src.relative_to(src.parents[4]).parent.parent
                reported = Path(record["executable"]).resolve()
                # Cargo may place a test harness outside debug/deps.
                binary = (
                    reported if reported.is_relative_to(target)
                    else target / "debug/deps" / reported.name
                )
                yield str(src.relative_to(src.parents[3])), crate, [binary, "--test-threads=1", "--nocapture"]
    elif mode == "ui":
        cwd = root / "apps/watch-desk"
        for test in sorted((cwd / "ui/src").rglob("*.test.ts*")):
            yield str(test.relative_to(cwd)), cwd, [
                "bun", "--no-env-file", "--config=ark/pipeline/bunfig.toml",
                "--tsconfig-override=ark/pipeline/tsconfig.json", "test",
                "--preload", "../../coverage.js", "--preload", "./ark/pipeline/test-setup.ts",
                "--timeout", "15000", "./" + str(test.relative_to(cwd))]
    else:
        for folder in ("backend/search", "backend/search/opensearch", "backend/tools",
                       "docs/tools", "demo", "scripts/ci", "deploy/uds/tools/tests", "deploy/helm/tools"):
            for test in sorted((root / folder).glob("test_*.py")):
                yield str(test.relative_to(root)), root, [
                    sys.executable, "-m", "unittest", "discover", "-s", folder, "-p", test.name, "-f"]


def execute(suite, ident, timeout, env):
    name, cwd, args = suite
    start = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="otis-test-") as tmp:
        with subprocess.Popen(args, cwd=cwd, start_new_session=True, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, env=dict(env, OTIS_MUTANT=str(ident),
                                                                 TMPDIR=tmp)) as proc:
            try:
                log, _ = proc.communicate(timeout=timeout)
                status = "passed" if proc.returncode == 0 else "failed"
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                log, _ = proc.communicate()
                status = "timeout"
    return status, log.decode(errors="replace"), time.monotonic() - start


def rust_cases(tests, env, *, integration):
    """Split Rust tests into individual cases, excluding any external corpora."""
    for name, cwd, args in tests:
        if integration and not name.startswith(("crates/parse-command-server/", "crates/parse-command-intake/")):
            continue
        flags = ["--ignored"] if integration else []
        names = subprocess.check_output([args[0], *flags, "--list"], text=True, cwd=cwd, env=env)
        skipped = set() if integration else set(subprocess.check_output(
            [args[0], "--ignored", "--list"], text=True, cwd=cwd, env=env
        ).splitlines())
        for line in names.splitlines():
            if line.endswith(": test") and line not in skipped:
                case = line.removesuffix(": test")
                yield name + "::" + case, cwd, [*args, *flags, "--exact", case]


def campaign(opts):
    root = opts.scratch.resolve()
    target = (opts.target or root / "backend/target").resolve()
    mutations = json.loads((root / "mutants.json").read_text())
    if opts.recheck:
        batch = opts.recheck.resolve()
        if batch == root or (batch / "mutants.json").read_bytes() != (root / "mutants.json").read_bytes():
            raise SystemExit("Rechecks require a separate UI snapshot with identical probe locations")
        rows = map(json.loads, (batch / "results.jsonl").read_text().splitlines())
        ids = {r["id"] for r in rows if r["status"] == "recheck"}
        mutations = [m for m in mutations if m["id"] in ids]
        if not mutations:
            print("No UI rechecks needed")
            return
    env = {k: v for k, v in os.environ.items() if k in
           ("HOME", "PATH", "LANG", "LC_ALL", "TZ", "SSL_CERT_FILE")}
    if opts.mode == "rust":
        # Architecture tests invoke offline Cargo from the pinned Rust image.
        for key in ("CARGO_HOME", "RUSTUP_HOME"):
            if key in os.environ:
                env[key] = os.environ[key]
    env["PYTHONPATH"] = os.pathsep.join(map(str, [root, root / "deploy/uds/tools"]))
    base = list(suites(root, opts.mode, target))
    tests = list(rust_cases(base, env, integration=False)) if opts.isolate_failures else base.copy()
    prefix = ""
    if opts.opensearch_port is not None:
        prefix = "integration-"
        env["PARSE_COMMAND_TEST_OPENSEARCH_URL"] = f"http://127.0.0.1:{opts.opensearch_port}"
        tests.extend(rust_cases(base, env, integration=True))
    if opts.isolate_failures:
        prior = root / (prefix + "results.jsonl")
        rows = [json.loads(line) for line in prior.read_text().splitlines()]
        if len(rows) != len(mutations) or {r["id"] for r in rows} != {m["id"] for m in mutations}:
            raise SystemExit("Run a complete campaign before isolating inconclusive results")
        pending = {r["id"] for r in rows if r["status"] in ("timeout", "error")}
        mutations = [m for m in mutations if m["id"] in pending]
        prefix += "isolated-"
    if not tests:
        raise SystemExit("No tests discovered")
    by_id = defaultdict(list)
    timings = {}
    failures = []
    with ThreadPoolExecutor(opts.jobs) as pool:
        future_tests = {pool.submit(execute, t, 0, 120, env): t for t in tests}
        for job in as_completed(future_tests):
            suite = future_tests[job]
            status, log, duration = job.result()
            if status != "passed" and opts.mode == "ui":
                print("Retrying baseline", suite[0], flush=True)
                status, log, duration = execute(suite, 0, 120, env)
            if status != "passed":
                failures.append(suite[0])
                (root / (Path(suite[0]).name + ".failure")).write_text(log)
                print(status, suite[0], log[-650:], flush=True)
                continue
            timings[suite[0]] = duration
            for ident in set(map(int, re.findall(r"OTIS_COVER:(\d+)", log))):
                by_id[ident].append(suite)
    if failures or not by_id:
        raise SystemExit(f"Invalid baseline: {len(failures)} failures, {len(by_id)} probes")
    covered = sum(m["id"] in by_id for m in mutations)
    print(f"{len(tests)} suites, {covered} of {len(mutations)} mutants covered", flush=True)
    for items in by_id.values():
        items.sort(key=lambda s: timings[s[0]])
    (root / (prefix + "coverage.json")).write_text(json.dumps({k: [t[0] for t in v] for k, v in by_id.items()}))

    def run(mutant):
        ident = mutant["id"]
        attempts = 0
        unresolved = None
        for suite in by_id.get(ident, []):
            attempts += 1
            limit = max(20 if opts.mode == "ui" else 8, timings[suite[0]] * 5)
            status, log, _ = execute(suite, ident, limit, env)
            if status != "passed":
                if status == "failed" and opts.mode == "ui" and "waitForWrapper" in log:
                    status, log, _ = execute(suite, ident, 30, env)
                    if status == "passed":
                        continue
                if status == "failed":
                    status = "killed" if re.search(
                        r"(test result: FAILED|\(fail\)|FAILED \((?:failures|errors)=)", log
                    ) else "error"
                if status == "error":
                    (root / f"mutant-{ident}.failure").write_text(log)
                if status in ("error", "timeout"):
                    unresolved = status, suite[0]
                    continue
                return dict(mutant, status=status, suite=suite[0], attempts=attempts)
        if unresolved:
            return dict(mutant, status=unresolved[0], suite=unresolved[1], attempts=attempts)
        return dict(mutant, status="survived" if attempts else "uncovered", attempts=attempts)

    output = root / ("rechecks.jsonl" if opts.recheck else prefix + "results.jsonl")
    done = {}
    if opts.resume and output.exists():
        done = {r["id"]: r for r in map(json.loads, output.read_text().splitlines())}
    counters = Counter(r["status"] for r in done.values())
    with ThreadPoolExecutor(opts.jobs) as pool, output.open("a" if opts.resume else "w") as handle:
        jobs = [pool.submit(run, m) for m in mutations if m["id"] not in done]
        for job in as_completed(jobs):
            result = job.result()
            print(json.dumps(result), file=handle, flush=True)
            counters[result["status"]] += 1
            if sum(counters.values()) % 100 == 0:
                print(sum(counters.values()), dict(counters), flush=True)
    print("Total", dict(counters), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["rust", "ui", "python"])
    parser.add_argument("scratch", type=Path)
    parser.add_argument("--jobs", type=int, default=2)
    parser.add_argument("--target", type=Path, help="Rust build output directory")
    parser.add_argument("--opensearch-port", type=int,
                        help="Also run ignored Rust tests on a disposable loopback OpenSearch instance")
    parser.add_argument("--isolate-failures", action="store_true",
                        help="Retry Rust errors and timeouts using one process per test case")
    parser.add_argument("--resume", action="store_true", help="Only for an unchanged scratch tree")
    parser.add_argument("--recheck", type=Path, help="Batched UI directory with unresolved probes")
    options = parser.parse_args()
    if options.recheck and options.mode != "ui":
        parser.error("--recheck is for UI runs only")
    if options.isolate_failures and options.mode != "rust":
        parser.error("--isolate-failures requires a prior Rust run")
    if options.opensearch_port is not None and (
            options.mode != "rust" or not 1 <= options.opensearch_port <= 65535):
        parser.error("--opensearch-port requires Rust and a valid port")
    campaign(options)
