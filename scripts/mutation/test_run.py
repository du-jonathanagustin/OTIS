"""Regression checks for mutation suite discovery."""
import json
from pathlib import Path
import tempfile
import unittest

from run import suites


class RustSuitePathsTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name).resolve()
        self.target = self.root / "backend/target"
        self.source = self.root / "backend/crates/core/src/lib.rs"

    def binary_for(self, executable):
        record = {
            "target": {"src_path": str(self.source)},
            "profile": {"test": True},
            "executable": str(executable),
        }
        (self.root / "cargo.jsonl").write_text(json.dumps(record) + "\n")
        return list(suites(self.root, "rust", self.target))[0][2][0]

    def test_uses_cargo_reported_nested_executable_under_target(self):
        executable = self.target / "debug/build/core-hash/out/core-tests"
        self.assertEqual(self.binary_for(executable), executable)

    def test_rebases_legacy_deps_path_when_target_differs(self):
        executable = Path("/old-target/debug/deps/core-tests")
        self.assertEqual(self.binary_for(executable), self.target / "debug/deps/core-tests")
