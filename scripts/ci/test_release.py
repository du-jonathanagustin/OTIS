import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import release


class ReleaseTests(unittest.TestCase):
    def test_go_module_archives_must_appear_at_their_own_manifest(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "backend").mkdir()
            (root / "backend/Cargo.lock").write_text("package = []")
            for name in ["app", "library"]:
                (root / name).mkdir()
                (root / name / "go.mod").write_text(f"module example.test/{name}\n")
                (root / name / "go.sum").write_text(
                    "example.test/indirect v1.0.0/go.mod h1:manifest\n"
                    "example.test/shared v2.0.0+incompatible h1:archive\n")
            locations = [{"name": "syft:location:0:path", "value": "/app/go.mod"}]
            row = {"purl": "pkg:golang/example.test/shared@v2.0.0%2Bincompatible",
                   "properties": locations}
            with self.assertRaisesRegex(ValueError, r"/library/go.mod: pkg:golang/example.test/shared@v2"):
                release.check_lockfiles(root, [row])
            locations.append({"name": "syft:location:1:path", "value": "/library/go.mod"})
            release.check_lockfiles(root, [row])
            row["purl"] = "pkg:golang/example.test/shared@v2.0.1"
            with self.assertRaisesRegex(ValueError, r"v2\.0\.0\+incompatible"):
                release.check_lockfiles(root, [row])

    def test_cargo_requires_registry_versions_and_preserves_build_metadata(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "backend").mkdir()
            (root / "backend/Cargo.lock").write_text(
                '[[package]]\nname="local"\nversion="0.1.0"\n'
                '[[package]]\nname="lib"\nversion="1.2.3+4"\nsource="registry+https://example.test"\n')
            row = {"purl": "pkg:cargo/lib@1.2.3+4", "properties": [
                {"name": "syft:location:0:path", "value": "/backend/Cargo.lock"}]}
            release.check_lockfiles(root, [row])
            row["purl"] = "pkg:cargo/lib@1.2.3"
            with self.assertRaisesRegex(ValueError, r"Cargo.lock: pkg:cargo/lib@1\.2\.3\+4"):
                release.check_lockfiles(root, [row])

    def test_cargo_git_dependency_requires_one_exact_distribution_at_the_lockfile(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "backend").mkdir()
            revision = "0123456789abcdef" * 2 + "01234567"
            origin = f"git+https://example.test/lib.git?rev={revision}#{revision}"
            lock = root / "backend/Cargo.lock"
            lock.write_text(f'[[package]]\nname="lib"\nversion="1.2.3"\nsource="{origin}"\n')
            ref = {"type": "distribution", "url": origin}
            row = {"purl": "pkg:cargo/lib@1.2.3", "externalReferences": [ref],
                   "properties": [{"name": "syft:location:0:path", "value": "/backend/Cargo.lock"}]}
            release.check_lockfiles(root, [row])
            for refs in ([], [dict(ref, type="website")], [dict(ref, url=origin[:-1] + "a")],
                         [dict(ref, url=origin.replace("example.test", "other.test"))], [ref, ref]):
                with self.subTest(refs=refs), self.assertRaisesRegex(ValueError, "Git origin"):
                    release.check_lockfiles(root, [dict(row, externalReferences=refs)])
            with self.assertRaisesRegex(ValueError, "Git origin"):
                release.check_lockfiles(root, [row, row])
            with self.assertRaisesRegex(ValueError, "omits packages"):
                release.check_lockfiles(root, [dict(row, properties=[])])

    def test_cargo_rejects_floating_or_mismatched_revisions(self):
        with tempfile.TemporaryDirectory() as temp:
            lock = Path(temp) / "Cargo.lock"
            rev = "a" * 40
            for suffix in [f"#{rev}", f"?branch=main#{rev}", "?rev=abc#abc",
                           f"?rev={rev}#{'b' * 40}"]:
                lock.write_text('[[package]]\nname="lib"\nversion="1.0.0"\n'
                                f'source="git+https://example.test/lib.git{suffix}"\n')
                with self.subTest(suffix=suffix), self.assertRaisesRegex(ValueError, "unpinned"):
                    list(release.locked_packages(lock))

    @patch("release.subprocess.check_output")
    def test_bun_packages_must_appear_at_each_lockfile(self, read):
        read.return_value = json.dumps({"alias": ["@types/test@2.0.0", "", {}, "sha512-..."],
                                        "ui": ["@local/ui@workspace:ui"]})
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "backend").mkdir()
            (root / "backend/Cargo.lock").write_text("package = []")
            (root / "bun.lock").touch()
            (root / "backend/bun.lock").touch()
            bom = root / "source.cdx.json"
            locations = [{"name": "syft:location:0:path", "value": "/bun.lock"},
                         {"name": "other", "value": "/backend/bun.lock"}]
            report = {"bomFormat": "CycloneDX", "metadata": {"component": {"version": "abc"}},
                      "components": [{"purl": "pkg:npm/%40types/test@2.0.0", "properties": locations}]}
            bom.write_text(json.dumps(report))
            with self.assertRaisesRegex(ValueError, "/backend/bun.lock: pkg:npm/@types/test@2.0.0"):
                release.inventory(bom, "abc", root)
            locations[1]["name"] = "syft:location:1:path"
            bom.write_text(json.dumps(report))
            self.assertEqual(release.inventory(bom, "abc", root)["components"], 1)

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
