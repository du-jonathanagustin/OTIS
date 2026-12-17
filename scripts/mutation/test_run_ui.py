"""Exercise Bun registration through the same hooks as the UI campaign."""
import os
from pathlib import Path
import shutil
import tempfile
import unittest

from run_ui import baseline, batch, instrument


@unittest.skipUnless(shutil.which("bun"), "UI tests require Bun")
class SerialRegistrationTest(unittest.TestCase):
    def test_serial_test_records_coverage_and_detects_inversion(self):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            name = "serial.test.ts"
            (root / name).write_text(
                'import { expect, test } from "bun:test";\n'
                'test.serial("decision", () => expect(globalThis.__otis_decision(7, true)).toBe(true));\n'
            )
            suite = (name, root, ["bun", "test", "--preload", "./coverage.js", "./" + name])
            instrument(root, [suite])
            env = {"PATH": os.environ["PATH"]}
            hits, _, count = baseline(suite, env)
            self.assertEqual((hits, count), ({(1, 7)}, 1))
            self.assertEqual(batch(suite, [(1, 7)], env)[1, 7], "fail")
