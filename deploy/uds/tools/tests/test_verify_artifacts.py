"""Zarf 0.86 embeds a tar of Syft JSON reports, including one per image."""
import io
import json
from pathlib import Path
import sys
import tarfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from verify_artifacts import verify_sboms

SEARCH = 'registry.invalid/search@sha256:' + 'a' * 64
BOOTSTRAP = 'registry.invalid/bootstrap@sha256:' + 'b' * 64


def image(ref):
    return {'source': {'type': 'image', 'metadata': {'userInput': ref},
                       'version': ref.partition('@')[2]},
            'artifacts': [{'name': 'sample-package'}]}


def archive(entries):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w') as tar:
        for path, data in entries:
            member = tarfile.TarInfo(path)
            member.size = len(data)
            tar.addfile(member, io.BytesIO(data))
    return buffer.getvalue()


def verify(docs):
    files = [(f'{i}.json', json.dumps(doc).encode()) for i, doc in enumerate(docs)]
    bundles = [('sboms.tar', archive(files))] if files else []
    with tarfile.open(fileobj=io.BytesIO(archive(bundles))) as package:
        return verify_sboms(package, {SEARCH, BOOTSTRAP})


class PackageInventoryTests(unittest.TestCase):
    def test_both_search_and_bootstrap_are_accounted_for_by_digest(self):
        reports = [image(BOOTSTRAP), {'source': {'type': 'directory'}}, image(SEARCH)]
        self.assertEqual(verify(reports), {SEARCH: 1, BOOTSTRAP: 1})

    def test_absent_duplicate_empty_and_unrelated_reports_fail(self):
        bad_digest = image(BOOTSTRAP)
        bad_digest['source']['version'] = SEARCH.partition('@')[2]
        for docs in [[], [image(SEARCH)], [image(SEARCH), image(SEARCH), image(BOOTSTRAP)],
                     [image(SEARCH), image(BOOTSTRAP.replace('bootstrap', 'other'))],
                     [image(SEARCH), dict(image(BOOTSTRAP), artifacts=[])],
                     [image(SEARCH), dict(image(BOOTSTRAP), artifacts={})],
                     [image(SEARCH), bad_digest]]:
            with self.subTest(docs=docs), self.assertRaises(ValueError):
                verify(docs)
