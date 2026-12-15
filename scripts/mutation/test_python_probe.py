"""Keep decision coverage independent of CLI output capture."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


class PythonProbeTests(unittest.TestCase):
    def test_captured_diagnostics_do_not_hide_decisions_or_affect_switching(self):
        program = """
from contextlib import redirect_stderr
from io import StringIO
import sys
with redirect_stderr(StringIO()) as errors:
    print('diagnostic', file=sys.stderr)
    print(__otis_decision__(7, False), __otis_decision__(7, True), __otis_decision__(8, False))
assert errors.getvalue() == 'diagnostic\\n'
"""
        with tempfile.TemporaryDirectory() as work:
            shutil.copyfile(Path(__file__).with_name("python_probe.py"), Path(work) / "sitecustomize.py")
            for active, values, markers in [
                ("0", "False True False", ["OTIS_COVER:7", "OTIS_COVER:8"]),
                ("7", "True False False", []),
            ]:
                with self.subTest(active=active):
                    result = subprocess.run(
                        [sys.executable, "-c", program], cwd=work, text=True, check=True,
                        env=dict(os.environ, PYTHONPATH=work, OTIS_MUTANT=active), capture_output=True,
                    )
                    self.assertEqual(result.stdout.strip(), values)
                    self.assertEqual(result.stderr.splitlines(), markers)
