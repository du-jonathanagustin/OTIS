import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest

import release


class ReleaseTests(unittest.TestCase):
    def test_package_is_independent_of_order_and_timestamps(self):
        with tempfile.TemporaryDirectory() as temp:
            results = []
            for stamp, names in [(1, ("a", "b")), (12, ("b", "a"))]:
                raw = Path(temp) / "source.tgz"
                with tarfile.open(raw, "w:gz") as archive:
                    for name in names:
                        entry = tarfile.TarInfo("otis/" + name)
                        entry.mtime = stamp
                        entry.size = 1
                        archive.addfile(entry, io.BytesIO(name.encode()))
                path = Path(temp) / f"result-{stamp}.tgz"
                release.canonical_chart(raw, path)
                results.append(release.digest(path))
                with tarfile.open(path) as archive:
                    self.assertEqual(archive.extractfile("otis/a").read(), b"a")
            self.assertEqual(results[0], results[1])

    def test_validate_version_and_never_overwrite_evidence(self):
        for version in ["latest", "v1.0", "1.0.0-rc.01", "../example", "1.0.0/other"]:
            with self.assertRaises(ValueError):
                release.build(version, Path("."))
        for version in ["0.2.1", "0.3.0-rc.1"]:
            with self.assertRaises(FileExistsError):
                release.build(version, Path("."))

    def test_inventory_ties_license_gaps_to_exact_commit(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "bom.json"
            report = {"bomFormat": "CycloneDX", "metadata": {"component": {"version": "abc"}},
                      "components": [{"name": "first"}, {"name": "second", "licenses": [{"expression": "MIT"}]}]}
            path.write_text(json.dumps(report))
            self.assertEqual(release.inventory(path, "abc")["missingLicenseMetadata"], ["first"])
            with self.assertRaises(ValueError):
                release.inventory(path, "xyz")
            report["components"].clear()
            path.write_text(json.dumps(report))
            with self.assertRaises(ValueError):
                release.inventory(path, "abc")

    def test_chart_rejects_files_outside_root_paths_and_links(self):
        with tempfile.TemporaryDirectory() as temp:
            for i, (name, kind) in enumerate([
                    ("other/a", tarfile.REGTYPE), ("otis/../a", tarfile.REGTYPE),
                    ("otis/link", tarfile.SYMTYPE)]):
                raw = Path(temp) / "source.tgz"
                with tarfile.open(raw, "w:gz") as archive:
                    entry = tarfile.TarInfo(name)
                    entry.type = kind
                    archive.addfile(entry)
                with self.assertRaises(ValueError):
                    release.canonical_chart(raw, Path(temp) / f"{i}.tgz")

    def test_rejects_wrong_inventory_format(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "bom.json"
            path.write_text(json.dumps({"bomFormat": "unknown", "metadata": {"component": {"version": "abc"}},
                                        "components": [{"name": "first"}]}))
            with self.assertRaises(ValueError):
                release.inventory(path, "abc")
