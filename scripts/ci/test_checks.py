import os
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REF = ("ghcr.io/du-jonathanagustin/otis-opensearch-base:3.9.0-3b55f6b6"
       "@sha256:3b55f6b6249cfdb92b52ee59adc8a266203ba9ef9f5d82544fad6f1af2f3609e")


class SearchImageChecks(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)
        self.script = self.root / "scripts/ci/checks.sh"
        self.script.parent.mkdir(parents=True)
        self.script.write_text((ROOT / "scripts/ci/checks.sh").read_text())
        backend = self.root / "backend"
        backend.mkdir()
        (backend / "Dockerfile").write_text("FROM rust:1@sha256:" + "a" * 64 + "\n")
        self.search = backend / "search/opensearch/Dockerfile"
        self.search.parent.mkdir(parents=True)
        bindir = self.root / "bin"
        bindir.mkdir()
        stub = bindir / "podman"
        stub.write_text('#!/bin/sh\nprintf "%s\\n" "$@" > "$PODMAN_ARGS"\nexit 42\n')
        stub.chmod(0o755)
        self.args = self.root / "podman.args"
        self.env = os.environ.copy()
        self.env["PATH"] = str(bindir) + os.pathsep + self.env["PATH"]
        self.env["PODMAN_ARGS"] = str(self.args)

    def run_with_ref(self, ref):
        self.search.write_text(f"FROM {ref} AS build\nFROM {ref}\n")
        return subprocess.run(["bash", str(self.script), "rust"], cwd=self.root,
                              env=self.env, capture_output=True, text=True)

    def test_dockerfile_uses_same_upstream_digest_in_both_stages(self):
        dockerfile = ROOT / "backend/search/opensearch/Dockerfile"
        refs = [line.split()[1] for line in dockerfile.read_text().splitlines()
                if line.startswith("FROM ")]
        self.assertEqual(refs, [REF, REF])

    def test_pinned_reference_reaches_podman_unchanged(self):
        result = self.run_with_ref(REF)
        self.assertEqual(result.returncode, 42, result.stderr)
        self.assertEqual(self.args.read_text().splitlines()[-1], REF)

    def test_unpinned_or_wrong_reference_is_rejected_before_podman(self):
        for ref in (REF.split("@")[0], REF.split("@")[0] + "@sha256:abcd",
                    REF.replace("ghcr.io", "docker.io", 1)):
            with self.subTest(ref=ref):
                result = self.run_with_ref(ref)
                self.assertEqual(result.returncode, 1, result.stderr)
                self.assertIn("Expected a digest-pinned GHCR", result.stderr)
                self.assertFalse(self.args.exists())


if __name__ == "__main__":
    unittest.main()
