import hashlib
import tempfile
import unittest
from pathlib import Path
import zipfile

from verify_opensaml_rebuild import FIXES, verify_bundle, verify_downloads


class OpenSAMLRebuildTests(unittest.TestCase):
    def test_downloads_require_one_matching_cached_artifact_per_coordinate(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            lock = []
            for key, version in FIXES.items():
                group, name = key.split("/")
                jar = root / group / name / version / "cache" / f"{name}-{version}.jar"
                jar.parent.mkdir(parents=True)
                jar.write_bytes(name.encode())
                path = f"{group.replace('.', '/')}/{name}/{version}/{jar.name}"
                lock.append({"maven_path": path, "sha256": hashlib.sha256(name.encode()).hexdigest()})
            verify_downloads(lock, root)
            jar.write_bytes(b"modified")
            with self.assertRaisesRegex(ValueError, "checksum mismatch"):
                verify_downloads(lock, root)
            jar.write_bytes(name.encode())
            duplicate = jar.parents[1] / "other" / jar.name
            duplicate.parent.mkdir()
            duplicate.write_bytes(jar.read_bytes())
            with self.assertRaisesRegex(ValueError, "checksum mismatch"):
                verify_downloads(lock, root)

    def archives(self, directory, *, class_bytes=b'upstream class', version_override=None, extra=None):
        original, rebuilt = Path(directory) / 'original.jar', Path(directory) / 'rebuilt.jar'
        with zipfile.ZipFile(original, 'w') as jar:
            jar.writestr('org/opensaml/Example.class', b'upstream class')
        with zipfile.ZipFile(rebuilt, 'w') as jar:
            jar.writestr('org/opensaml/Example.class', class_bytes)
            for name, version in FIXES.items():
                jar.writestr('META-INF/maven/' + name + '/pom.properties',
                             'version=' + (version_override or version) + '\n')
            if extra:
                jar.writestr(extra, b'new class')
        return original, rebuilt

    def test_accepts_unchanged_upstream_classes_with_resolved_versions(self):
        with tempfile.TemporaryDirectory() as directory:
            verify_bundle(*self.archives(directory, extra='org/jspecify/annotations/Nullable.class'))

    def test_rejects_changed_classes_old_metadata_and_unexpected_additions(self):
        for kwargs in [{'class_bytes': b'changed'}, {'version_override': 'old'},
                       {'extra': 'com/fasterxml/jackson/Unexpected.class'}]:
            with self.subTest(kwargs=kwargs), tempfile.TemporaryDirectory() as directory:
                with self.assertRaises(ValueError):
                    verify_bundle(*self.archives(directory, **kwargs))


if __name__ == '__main__':
    unittest.main()
