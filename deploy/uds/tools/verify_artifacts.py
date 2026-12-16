#!/usr/bin/env python3
"""Verify packaged namespaces, images, chart values and Zarf image SBOMs.

Requires Python 3.14's standard-library Zstandard archive reader.
"""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile


def yaml_json(data):
    return json.loads(subprocess.check_output(
        ['uds', 'zarf', 'tools', 'yq', '-o=json', '.'], input=data))

def yaml_documents(data):
    return json.loads(subprocess.check_output(['uds', 'zarf', 'tools', 'yq', 'eval-all', '-o=json', '[.]'], input=data))

def package_definition(data):
    documents = yaml_documents(data)
    matches = [d for d in documents if isinstance(d, dict) and d.get('apiVersion') == 'zarf.dev/v1beta1']
    if len(matches) != 1 or matches[0].get('kind') != 'ZarfPackageConfig':
        raise ValueError('Expected exactly one v1beta1 ZarfPackageConfig')
    return matches[0]
def verify_transfer(bundle, namespace):
    """Check the two inputs used by the installer before accessing Kubernetes."""
    directory = bundle.parent
    checksums = {}
    for line in (directory / 'SHA256SUMS').read_text().splitlines():
        digest, _, name = line.partition('  ')
        if not name or not re.fullmatch(r'[0-9a-f]{64}', digest) or name in checksums:
            raise ValueError('Malformed or duplicate release checksum')
        checksums[name] = digest
    raw = (directory / 'artifact-lock.json').read_bytes()
    if hashlib.sha256(raw).hexdigest() != checksums.get('artifact-lock.json'):
        raise ValueError('Artifact lock checksum mismatch')
    lock = json.loads(raw)
    if not isinstance(lock, dict) or not lock.get('version'):
        raise ValueError('Missing version in artifact lock')
    if lock.get('namespace') != namespace:
        raise ValueError('Bundle namespace does not match configuration')
    if bundle.name != f"uds-bundle-parse-command-arm64-{lock['version']}.tar.zst":
        raise ValueError('Bundle filename does not match the locked release')
    with bundle.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != checksums.get(bundle.name):
            raise ValueError('Bundle checksum mismatch')


def read_member(archive, name):
    members = [m for m in archive if m.name == name]
    if len(members) != 1 or not members[0].isfile() or not members[0].size:
        raise ValueError(f'Expected one nonempty file named {name}')
    return archive.extractfile(members[0]).read()


def verify_component(archive, component, namespace, values):
    """Match the single chart declared by each OTIS component to its archive."""
    name = component['name']
    charts = component.get('charts', [])
    if component.get('optional', False) is not False or len(charts) != 1:
        raise ValueError(f'{name}: expected a required component with one chart')
    chart = charts[0]
    expected = 'parse-command-config' if name == 'uds-config' else f'parse-command-{name}'
    if chart.get('name') != expected or chart.get('namespace') != namespace:
        raise ValueError(f'{name}: incorrect chart name or namespace')
    if chart.get('valuesFiles', []) != ([{'path': 'images.yaml'}] if values else []):
        raise ValueError(f'{name}: incorrect chart values references')
    if any(not isinstance(i, dict) or i.get('source', 'registry') != 'registry' or not isinstance(i.get('name'), str) for i in component.get('images', [])) or sorted(i['name'] for i in component.get('images', [])) != sorted(values.values()):
        raise ValueError(f'{name}: packaged image inventory differs from lock')
    payload = read_member(archive, f'components/{name}.tar')
    with tarfile.open(fileobj=io.BytesIO(payload)) as nested:
        chart_id = expected
        read_member(nested, f'{name}/charts/{chart_id}.tgz')
        files = [m for m in nested if m.isfile() and '/values/' in m.name]
        if len(files) != len(chart.get('valuesFiles', [])):
            raise ValueError(f'{name}: incorrect number of chart values files')
        if values and yaml_json(read_member(nested, f'{name}/values/{chart_id}-0')) != values:
            raise ValueError(f'{name}: packaged chart image values differ from lock')


def verify_sboms(archive, expected):
    """Check Zarf's embedded Syft image JSON against the release image lock."""
    inventory = {}
    for member in archive:
        if not member.name.startswith('sboms/images/') or not member.name.endswith('.json'):
            continue
        if not member.isfile():
            raise ValueError('Invalid embedded image SBOM entry')
        doc = json.load(archive.extractfile(member))
        source = doc.get('source', {})
        if source.get('type') != 'image':
            raise ValueError('Invalid image SBOM source')
        ref = source.get('metadata', {}).get('userInput')
        if ref not in expected or ref in inventory:
            raise ValueError('Unexpected or duplicate image SBOM')
        if source.get('version') != ref.partition('@')[2]:
            raise ValueError('Image SBOM digest differs from lock')
        artifacts = doc.get('artifacts')
        if not isinstance(artifacts, list) or not artifacts:
            raise ValueError('Missing or empty package inventory in image SBOM')
        inventory[ref] = len(artifacts)
    if set(inventory) != set(expected):
        raise ValueError('Missing image SBOM for a locked image')
    return inventory

def verify_packages(directory, version, namespace, images):
    keys = {'BOOTSTRAP_IMAGE', 'SEARCH_IMAGE', 'SERVER_IMAGE', 'UI_IMAGE'}
    if set(images) != keys or any(
        not isinstance(ref, str) or not re.fullmatch(r'[^@\s]+@sha256:[0-9a-f]{64}', ref)
        for ref in images.values()
    ):
        raise ValueError('Expected four digest-pinned images in the artifact lock')
    for name, key in [('opensearch', 'SEARCH'), ('server', 'SERVER'), ('ui', 'UI')]:
        path = directory / f'zarf-package-parse-command-{name}-arm64-{version}.tar.zst'
        with tarfile.open(path) as archive:
            definition = package_definition(read_member(archive, 'zarf.yaml'))
            metadata = definition['metadata']
            if (metadata.get('name') != f'parse-command-{name}'
                    or metadata.get('version') != version or metadata.get('architecture') != 'arm64'):
                raise ValueError(f'{name}: packaged name, version or architecture differs from release')
            expected = {'image': images[key + '_IMAGE']}
            components = definition['components']
            names = ['uds-config', name] if name == 'opensearch' else [name]
            if [c['name'] for c in components] != names:
                raise ValueError(f'{name}: incorrect component list or deployment order')
            if name == 'opensearch':
                expected['bootstrapImage'] = images['BOOTSTRAP_IMAGE']
                verify_component(archive, components[0], namespace, {})
            verify_component(archive, components[-1], namespace, expected)
            for ref, count in verify_sboms(archive, set(expected.values())).items():
                print(f'{name}: {ref} has {count} SBOM artifacts')
    print('Verified all packaged chart namespaces, concrete digest values, image inventories and SBOMs.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--release', type=Path, required=True)
    args = parser.parse_args()
    lock = json.loads((args.release / 'artifact-lock.json').read_text())
    verify_packages(args.release / 'packages', lock['version'], lock['namespace'], lock['images'])


if __name__ == '__main__':
    main()
