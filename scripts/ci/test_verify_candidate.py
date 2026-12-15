import json
from pathlib import Path
import tempfile
import unittest

from release import digest
from verify_candidate import verify


class CandidateTests(unittest.TestCase):
    version = "0.3.0-rc.2"
    commit = "a" * 40

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.chart = self.root / f"otis-{self.version}.tgz"
        self.chart.write_bytes(b"chart")
        self.sbom = self.root / "source.cdx.json"
        self.sbom.write_text(json.dumps({
            "bomFormat": "CycloneDX", "metadata": {"component": {"version": self.commit}},
            "components": [{"name": "first", "purl": "pkg:cargo/first@1"}]}))
        self.metadata = {
            "formatVersion": 1, "version": self.version, "sourceCommit": self.commit,
            "chartSha256": digest(self.chart), "sourceSbomSha256": digest(self.sbom),
            "sourceInventory": {"components": 1, "missingLicenseMetadata": ["pkg:cargo/first@1"]}}
        self.manifest = self.root / "SHA256SUMS"
        self.write_manifest()

    def write_manifest(self, **changes):
        metadata = self.root / "candidate.json"
        metadata.write_text(json.dumps({**self.metadata, **changes}))
        self.manifest.write_text("".join(f"{digest(p)}  {p.name}\n" for p in [metadata, self.chart, self.sbom]))

    def test_requires_full_approved_revision_and_version(self):
        verify(self.root, self.version, self.commit)
        for version, commit in [(self.version, "abc"), ("../other", self.commit), ("0.3.0", self.commit),
                                (self.version, "b" * 40)]:
            with self.assertRaises(ValueError):
                verify(self.root, version, commit)

    def test_rechecks_inventory_and_digests_even_when_manifest_matches(self):
        for key in self.metadata:
            self.write_manifest(**{key: None})
            with self.subTest(key=key), self.assertRaises(ValueError):
                verify(self.root, self.version, self.commit)

    def test_rejects_modified_files_incomplete_manifests_and_unexpected_files(self):
        self.chart.write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "manifest"):
            verify(self.root, self.version, self.commit)
        self.chart.write_bytes(b"chart")
        self.manifest.write_text("")
        with self.assertRaisesRegex(ValueError, "manifest"):
            verify(self.root, self.version, self.commit)
        self.write_manifest()
        (self.root / "other").touch()
        with self.assertRaisesRegex(ValueError, "file set"):
            verify(self.root, self.version, self.commit)

    def test_rejects_links_even_when_digest_matches(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = self.chart.rename(Path(tmp) / self.chart.name)
            self.chart.symlink_to(target)
            with self.assertRaisesRegex(ValueError, "regular file"):
                verify(self.root, self.version, self.commit)
