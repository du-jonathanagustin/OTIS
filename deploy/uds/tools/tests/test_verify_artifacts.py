"""Zarf 1.1 embeds Syft image JSON directly under sboms/images."""
from contextlib import redirect_stdout
import hashlib
import io
import json
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from verify_artifacts import verify_packages, verify_sboms, verify_transfer, package_definition

SEARCH = 'registry.invalid/search@sha256:' + 'a' * 64
BOOTSTRAP = 'registry.invalid/bootstrap@sha256:' + 'b' * 64
IMAGES = {'SEARCH_IMAGE': SEARCH, 'BOOTSTRAP_IMAGE': BOOTSTRAP,
          'SERVER_IMAGE': 'registry.invalid/server@sha256:' + 'c' * 64,
          'UI_IMAGE': 'registry.invalid/ui@sha256:' + 'd' * 64}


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
    files = [(f'sboms/images/{i}.json', json.dumps(doc).encode()) for i, doc in enumerate(docs)]
    with tarfile.open(fileobj=io.BytesIO(archive(files))) as package:
        return verify_sboms(package, {SEARCH, BOOTSTRAP})


class PackageInventoryTests(unittest.TestCase):
    def test_both_search_and_bootstrap_are_accounted_for_by_digest(self):
        reports = [image(BOOTSTRAP), image(SEARCH)]
        self.assertEqual(verify(reports), {SEARCH: 1, BOOTSTRAP: 1})

    def test_absent_duplicate_empty_and_unrelated_reports_fail(self):
        bad_digest = image(BOOTSTRAP)
        bad_digest['source']['version'] = SEARCH.partition('@')[2]
        for docs in [[], [image(SEARCH)], [image(SEARCH), image(SEARCH), image(BOOTSTRAP)],
                     [image(SEARCH), image(BOOTSTRAP.replace('bootstrap', 'other'))],
                     [image(SEARCH), dict(image(BOOTSTRAP), artifacts=[])],
                     [image(SEARCH), dict(image(BOOTSTRAP), artifacts={})],
                     [image(SEARCH), bad_digest],
                     [image(SEARCH), {'source': {'type': 'directory'}}]]:
            with self.subTest(docs=docs), self.assertRaises(ValueError):
                verify(docs)


class TransferTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        root = Path(work.name)
        self.bundle = root / 'uds-bundle-parse-command-arm64-1.2.3.tar.zst'
        self.bundle.write_bytes(b'bundle')
        self.lock = root / 'artifact-lock.json'
        self.lock.write_text(json.dumps({'version': '1.2.3', 'namespace': 'otis'}))
        self.manifest = root / 'SHA256SUMS'
        self.lines = [hashlib.sha256(p.read_bytes()).hexdigest() + '  ' + p.name
                      for p in (self.bundle, self.lock)]
        self.manifest.write_text('\n'.join(self.lines) + '\n')

    def test_bundle_and_lock_are_both_verified(self):
        verify_transfer(self.bundle, 'otis')
        with self.assertRaisesRegex(ValueError, 'namespace'):
            verify_transfer(self.bundle, 'different')
        with self.assertRaisesRegex(ValueError, 'filename'):
            verify_transfer(self.bundle.with_name('different.tar.zst'), 'otis')
        self.bundle.write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'Bundle checksum'):
            verify_transfer(self.bundle, 'otis')
        self.bundle.write_bytes(b'bundle')
        self.lock.write_text(json.dumps({'version': '1.2.3', 'namespace': 'different'}))
        with self.assertRaisesRegex(ValueError, 'lock checksum'):
            verify_transfer(self.bundle, 'different')

    def test_missing_duplicate_or_invalid_checksums_fail(self):
        for lines in [self.lines[:1], self.lines[1:], self.lines * 2,
                      self.lines + ['bad  extra'], self.lines + ['a' * 64]]:
            with self.subTest(lines=lines), self.assertRaises(ValueError):
                self.manifest.write_text('\n'.join(lines))
                verify_transfer(self.bundle, 'otis')


def write_package(directory, name, edit=None):
    """Mirror the Zarf 0.86 component layout with small in-memory tar files."""
    values = {'image': IMAGES['SEARCH_IMAGE' if name == 'opensearch' else name.upper() + '_IMAGE']}
    if name == 'opensearch':
        values['bootstrapImage'] = BOOTSTRAP
    chart = {'name': 'parse-command-' + name, 'namespace': 'otis', 'valuesFiles': [{'path': 'images.yaml'}]}
    component = {'name': name, 'images': [{'name': ref, 'source': 'registry'} for ref in values.values()], 'charts': [chart]}
    definition = {'apiVersion': 'zarf.dev/v1beta1', 'kind': 'ZarfPackageConfig', 'metadata': {'name': chart['name'], 'version': '1.2.3', 'architecture': 'arm64'}, 'components': [component]}
    chart_id = chart['name']
    files = [(f'{name}/charts/{chart_id}.tgz', b'chart'),
             (f'{name}/values/{chart_id}-0', json.dumps(values).encode())]
    nested = []
    if name == 'opensearch':
        config = {'name': 'parse-command-config', 'namespace': 'otis'}
        definition['components'].insert(0, {'name': 'uds-config', 'charts': [config]})
        nested.append(('components/uds-config.tar', archive([
            ('uds-config/charts/parse-command-config.tgz', b'chart')])))
    if edit:
        edit(definition, files)
    nested.append((f'components/{name}.tar', archive(files)))
    reports = [(f'sboms/images/{key}.json', json.dumps(image(ref)).encode()) for key, ref in values.items()]
    nested.extend(reports + [('zarf.yaml', json.dumps([{'apiVersion': 'zarf.dev/v1alpha1'}, definition]).encode())])
    (directory / f'zarf-package-parse-command-{name}-arm64-1.2.3.tar.zst').write_bytes(archive(nested))


@patch('verify_artifacts.yaml_documents', json.loads)
@patch('verify_artifacts.yaml_json', json.loads)
class PackageStructureTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.directory = Path(work.name)
        for name in ('opensearch', 'server', 'ui'):
            write_package(self.directory, name)

    def check(self, images=IMAGES):
        with redirect_stdout(io.StringIO()):
            verify_packages(self.directory, '1.2.3', 'otis', images)
    def test_package_definition_requires_one_v1beta1(self):
        valid = {'apiVersion': 'zarf.dev/v1beta1', 'kind': 'ZarfPackageConfig'}
        legacy = {'apiVersion': 'zarf.dev/v1alpha1'}
        self.assertEqual(package_definition(json.dumps([legacy, valid]).encode()), valid)
        for docs in [[], [legacy], [valid, valid], [dict(valid, kind='Other')]]:
            with self.subTest(docs=docs), self.assertRaises(ValueError):
                package_definition(json.dumps(docs).encode())

    def test_all_packages_and_digest_pins_are_required(self):
        self.check()
        for images in [{}, dict(IMAGES, UI_IMAGE='registry.invalid/ui:latest'),
                       dict(IMAGES, SERVER_IMAGE=None)]:
            with self.subTest(images=images), self.assertRaisesRegex(ValueError, 'digest-pinned'):
                self.check(images)

    def test_incorrect_release_or_missing_component_fails(self):
        for field in ('name', 'version', 'architecture'):
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, 'release'):
                write_package(self.directory, 'ui', lambda d, files: d['metadata'].pop(field))
                self.check()
        write_package(self.directory, 'opensearch', lambda d, files: d['components'].reverse())
        with self.assertRaisesRegex(ValueError, 'deployment order'):
            self.check()

    def test_components_must_include_the_right_chart_and_images(self):
        for edit in [
            lambda c: c.update(optional=True),
            lambda c: c['charts'].clear(),
            lambda c: c['charts'][0].update(name='other'),
            lambda c: c['charts'][0].update(namespace='other'),
            lambda c: c['charts'][0].pop('valuesFiles'),
            lambda c: c['images'].append(c['images'][0]),
            lambda c: c['images'][0].update(source='file'),
            lambda c: c['images'][0].pop('name'),
            lambda c: c['charts'][0]['valuesFiles'][0].update(path='other'),
        ]:
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                write_package(self.directory, 'server', lambda d, files: edit(d['components'][0]))
                self.check()

    def test_missing_empty_duplicate_and_unlocked_files_fail(self):
        for edit in [
            lambda f: f.pop(0),
            lambda f: f.append(f[0]),
            lambda f: f.__setitem__(0, (f[0][0], b'')),
            lambda f: f.pop(1),
            lambda f: f.__setitem__(1, (f[1][0], b'{}')),
        ]:
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                write_package(self.directory, 'server', lambda d, files: edit(files))
                self.check()
