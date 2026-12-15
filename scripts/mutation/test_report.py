"""Regression checks for mutation evidence aggregation."""
import json
from pathlib import Path
import tempfile
import unittest

from report import collect


class ReportTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.fallback = self.root / "fallback"
        self.fallback.mkdir()
        self.probe = dict(id=1, file="example.ts", line=2, column=7, operator="===")
        for folder in (self.root, self.fallback):
            (folder / "mutants.json").write_text(json.dumps([self.probe]))
        self.batch = self.root / "results.jsonl"
        self.batch.write_text(json.dumps(dict(self.probe, status="recheck", attempts=3)))
        self.retry = self.fallback / "rechecks.jsonl"
        self.retry.write_text(json.dumps(dict(self.probe, status="timeout", attempts=1)))

    def test_only_final_status_counts(self):
        run = collect(self.root, "commit", self.fallback)
        self.assertEqual(run["counts"]["timeout"], 1)
        self.assertEqual(sum(run["counts"].values()), 1)
        self.assertEqual(run["results"][0]["batchAttempts"], 3)

    def test_missing_rechecks(self):
        with self.assertRaises(ValueError):
            collect(self.root, "commit")
        self.retry.write_text("")
        with self.assertRaises(ValueError):
            collect(self.root, "commit", self.fallback)

    def test_duplicate_probe(self):
        self.batch.write_text(self.batch.read_text() + "\n" + self.batch.read_text())
        with self.assertRaises(ValueError):
            collect(self.root, "commit", self.fallback)

    def test_stale_recheck(self):
        self.retry.write_text(json.dumps(dict(self.probe, line=9, status="killed")))
        with self.assertRaises(ValueError):
            collect(self.root, "commit", self.fallback)

    def test_isolated_confirmation_uses_only_a_definite_test_failure(self):
        (self.root / "integration-results.jsonl").write_text(self.retry.read_text())
        isolated = self.root / "integration-isolated-results.jsonl"
        for status in ("error", "survived", "uncovered", "killed"):
            with self.subTest(status=status):
                isolated.write_text(json.dumps(dict(self.probe, status=status, attempts=1)))
                run = collect(self.root, "commit", integration=True, isolated=True)
                result = run["results"][0]
                if status == "killed":
                    self.assertEqual(result["status"], "killed")
                    self.assertEqual(result["initialStatus"], "timeout")
                else:
                    self.assertEqual(result["status"], "timeout")
