#!/usr/bin/env python3
"""Combine complete mutation runs with their per-language source revisions."""
import argparse
from collections import Counter
import json
from pathlib import Path
import subprocess

FINAL = ("killed", "survived", "uncovered", "timeout", "error")
MODES = ("rust", "ui", "python")


def rows_by_id(path, expected, recheck=False):
    rows = {}
    for line in path.read_text().splitlines():
        row = json.loads(line)
        ident = row["id"]
        if ident in rows or ident not in expected:
            raise ValueError(f"{path}: duplicate or unexpected mutant {ident}")
        if any(row.get(k) != v for k, v in expected[ident].items()):
            raise ValueError(f"{path}: probe {ident} differs from the manifest")
        if row["status"] not in FINAL and not (recheck and row["status"] == "recheck"):
            raise ValueError(f"{path}: unexpected status for {ident}")
        rows[ident] = row
    if len(rows) != len(expected):
        raise ValueError(f"{path}: missing {len(expected) - len(rows)} results")
    return rows


def collect(root, revision, rechecks=None, *, integration=False, isolated=False):
    manifest = json.loads((root / "mutants.json").read_text())
    expected = {m["id"]: m for m in manifest}
    if not expected or len(expected) != len(manifest):
        raise ValueError(f"{root}: empty or duplicate probe manifest")
    prefix = "integration-" if integration else ""
    rows = rows_by_id(root / (prefix + "results.jsonl"), expected, recheck=rechecks is not None)
    if isolated:
        unresolved = {i: expected[i] for i, r in rows.items() if r["status"] in ("timeout", "error")}
        for ident, retry in rows_by_id(root / (prefix + "isolated-results.jsonl"), unresolved).items():
            if retry["status"] == "killed":
                rows[ident] = dict(retry, initialStatus=rows[ident]["status"])
    pending = {i: expected[i] for i, row in rows.items() if row["status"] == "recheck"}
    if pending:
        if json.loads((rechecks / "mutants.json").read_text()) != manifest:
            raise ValueError("UI recheck manifest mismatch")
        for ident, fresh in rows_by_id(rechecks / "rechecks.jsonl", pending).items():
            rows[ident] = dict(fresh, batchAttempts=rows[ident]["attempts"])
    counts = Counter(row["status"] for row in rows.values())
    return dict(revision=revision, counts={k: counts[k] for k in FINAL},
                results=[rows[i] for i in sorted(rows)])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for mode in MODES:
        parser.add_argument("--" + mode, type=Path, required=True)
        parser.add_argument("--" + mode + "-ref", required=True, help="Source commit for this run")
    parser.add_argument("--recheck", type=Path, help="UI fallback run directory")
    parser.add_argument("--rust-integration", action="store_true", help="Use the OpenSearch run")
    parser.add_argument("--rust-isolated", action="store_true", help="Include isolated Rust retries")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    runs = {}
    total = Counter()
    for mode in MODES:
        ref = getattr(args, mode + "_ref")
        revision = subprocess.check_output(
            ["git", "rev-parse", "--verify", "--end-of-options", ref + "^{commit}"], text=True
        ).strip()
        run = collect(getattr(args, mode), revision, args.recheck if mode == "ui" else None,
                      integration=mode == "rust" and args.rust_integration,
                      isolated=mode == "rust" and args.rust_isolated)
        runs[mode] = run
        total.update(run["counts"])
        print(mode, run["counts"])
    result = dict(total=sum(total.values()), counts=dict(total), runs=runs)
    args.output.write_text(json.dumps(result, indent=2) + "\n")
    print(result["total"], result["counts"])


if __name__ == "__main__":
    main()
