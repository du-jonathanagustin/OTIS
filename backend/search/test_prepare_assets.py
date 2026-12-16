"""Verify model and runtime preparation with small, offline fixtures."""
import contextlib
import gzip
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import prepare_assets
import prepare_native


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def bundle(files):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, value in files.items():
            archive.writestr(name, value)
    return data.getvalue()


class AssetPreparationTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(prepare_assets, "ROOT", self.root))
        self.enterContext(patch.object(prepare_native, "ROOT", self.root))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        self.fetch = self.enterContext(patch("urllib.request.urlopen"))
        self.assets = self.root / "assets"

    def pin(self, archive):
        (self.root / "model.json").write_text(json.dumps({
            "model_content_size_in_bytes": len(archive),
            "model_content_hash_value": sha256(archive),
        }))
        self.fetch.return_value = io.BytesIO(archive)

    def test_download_and_reuse_both_require_the_pinned_archive(self):
        original = bundle({"nested/tokenizer.json": b"tokenizer", "weights": b"sample"})
        self.pin(original)
        prepare_assets.main()
        archive = self.assets / "model.zip"
        self.assertEqual(archive.read_bytes(), original)
        self.assertEqual((self.assets / "tokenizer.json").read_bytes(), b"tokenizer")
        prepare_assets.main()
        self.fetch.assert_called_once_with(prepare_assets.URL, timeout=60)
        for data, error in [(original[:-1], "size_mismatch"), (b"x" * len(original), "checksum_mismatch")]:
            archive.write_bytes(data)
            with self.subTest(error=error), self.assertRaisesRegex(RuntimeError, error):
                prepare_assets.main()

    def test_invalid_download_cannot_be_promoted(self):
        for data, error in [(b"larger", "size_limit"), (b"wrong", "checksum_mismatch")]:
            self.pin(b"valid")
            self.fetch.return_value = io.BytesIO(data)
            with self.subTest(error=error), self.assertRaisesRegex(RuntimeError, error):
                prepare_assets.main()
            self.assertFalse((self.assets / "model.zip").exists())
            self.assertFalse((self.assets / "tokenizer.json").exists())

    def test_ambiguous_missing_or_oversized_tokenizer_is_rejected(self):
        for files in [{"other": b""}, {"a/tokenizer.json": b"a", "b/tokenizer.json": b"b"},
                      {"tokenizer.json": b"x" * 4_194_305}]:
            data = bundle(files)
            self.pin(data)
            self.assets.mkdir(exist_ok=True)
            (self.assets / "model.zip").write_bytes(data)
            with self.subTest(names=list(files)), self.assertRaisesRegex(RuntimeError, "tokenizer_archive_layout"):
                prepare_assets.main()
            self.assertFalse((self.assets / "tokenizer.json").exists())

    def test_download_retries_stop_at_success_or_deadline(self):
        failure = subprocess.CompletedProcess([], 1)
        success = subprocess.CompletedProcess([], 0)
        with patch.object(subprocess, "run", side_effect=[failure, success]) as run:
            prepare_native.download("https://example.invalid/files", self.root / "target")
            self.assertEqual(run.call_count, 2)
        with patch.object(subprocess, "run", return_value=failure) as run:
            with self.assertRaisesRegex(RuntimeError, "native_asset_download_deadline"):
                prepare_native.download("https://example.invalid/files", self.root / "target")
            self.assertEqual(run.call_count, 40)

    def test_native_cache_is_architecture_specific_resumable_and_verified(self):
        def download(url, target):
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(gzip.compress(b"library") if url.endswith(".gz") else b"bridge")

        (self.root / "opensearch").mkdir()
        for arch, classifier in [("amd64", "linux-x86_64"), ("arm64", "linux-aarch64")]:
            manifest = f"cpu-precxx11/{classifier}/lib.so.gz\n".encode()
            self.fetch.side_effect = lambda *args, **kwargs: io.BytesIO(manifest)
            folder = f"pytorch/2.5.1-cpu-precxx11-{classifier}"
            contents = {f"{folder}/lib.so": b"library", f"{folder}/0.31.1-libdjl_torch.so": b"bridge",
                        "pytorch/2.5.1.txt": manifest}
            lock = self.root / "opensearch" / f"native-{arch}.sha256"
            lock.write_text("".join(f"{sha256(contents[name])}  {name}\n" for name in sorted(contents)))
            with self.subTest(arch=arch), patch.object(sys, "argv", ["prepare_native.py", "--arch", arch]), \
                    patch.object(prepare_native, "download", side_effect=download) as fetch:
                prepare_native.main()
                prepare_native.main()
                self.assertEqual(fetch.call_count, 2)
                (self.assets / "native" / arch / "cache" / folder / "lib.so").write_bytes(b"changed")
                with self.assertRaisesRegex(RuntimeError, "native_cache_does_not_match_committed_lock"):
                    prepare_native.main()

    def test_native_manifest_validation_precedes_download(self):
        prefix = "cpu-precxx11/linux-x86_64/"
        with patch.object(sys, "argv", ["prepare_native.py"]), \
                patch.object(prepare_native.platform, "machine", return_value="x86_64"), \
                patch.object(prepare_native, "download") as download:
            for files, error in [([], "layout"), (["lib.so.gz"] * 33, "layout"),
                                 (["lib.so"], "path"), (["bad%2Fname.gz"], "path"), (["..gz"], "path")]:
                self.fetch.return_value = io.BytesIO("".join(prefix + name + "\n" for name in files).encode())
                with self.subTest(files=files), self.assertRaisesRegex(RuntimeError, "native_manifest_" + error):
                    prepare_native.main()
            download.assert_not_called()
