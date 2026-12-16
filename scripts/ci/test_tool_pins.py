import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FETCH = re.compile(r"(?m)^[ \t]*fetch (https://\S+) (\S+) \\\n[ \t]+([0-9a-f]{64})[ \t]*$")


class ToolPinTests(unittest.TestCase):
    def test_workflow_pins_match_local_installer(self):
        helper = FETCH.findall((ROOT / "scripts/ci/install-tools.sh").read_text())
        self.assertEqual(len(helper), 5)
        pins = {item[1]: item for item in helper}
        self.assertEqual(set(pins), {"helm.tar.gz", "uds", "prom.tar.gz", "bun.tar.gz", "syft.tar.gz"})
        workflow = (ROOT / ".github/workflows/verify.yml").read_text()
        contracts = workflow.split("\n  contracts:\n", 1)[1].split("\n  candidate:\n", 1)[0]
        candidate = workflow.split("\n  candidate:\n", 1)[1]
        self.assertEqual(len(FETCH.findall(workflow)), 7)
        self.assertEqual(FETCH.findall(contracts), [pins[name] for name in ("helm.tar.gz", "uds", "prom.tar.gz")])
        self.assertEqual(FETCH.findall(candidate), [pins[name] for name in ("helm.tar.gz", "uds", "bun.tar.gz", "syft.tar.gz")])
