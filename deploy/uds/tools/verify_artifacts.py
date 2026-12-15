#!/usr/bin/env python3
"""Verify packaged namespaces, images, chart values and Zarf image SBOMs.

Requires Python 3.14's standard-library Zstandard archive reader.
"""
import argparse
import io
import json
from pathlib import Path
import subprocess
import tarfile


def yaml_json(data):
    return json.loads(subprocess.check_output(
        ['uds', 'zarf', 'tools', 'yq', '-o=json', '.'], input=data))


def verify_sboms(archive, expected):
    """Check pinned Zarf's embedded Syft JSON against the release image lock."""
    bundles = [m for m in archive if m.name == 'sboms.tar' and m.isfile()]
    if len(bundles) != 1:
        raise ValueError('Expected one embedded Zarf sboms.tar')
    inventory = {}
    with tarfile.open(fileobj=archive.extractfile(bundles[0]), mode='r|*') as sboms:
        for member in sboms:
            if not member.isfile() or not member.name.endswith('.json'):
                continue
            doc = json.load(sboms.extractfile(member))
            source = doc.get('source', {})
            if source.get('type') != 'image':
                continue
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
    for name, key in [('opensearch', 'SEARCH'), ('server', 'SERVER'), ('ui', 'UI')]:
        path = directory / f'zarf-package-parse-command-{name}-arm64-{version}.tar.zst'
        with tarfile.open(path) as archive:
            definition = yaml_json(archive.extractfile('zarf.yaml').read())
            expected = {'image': images[key + '_IMAGE']}
            if name == 'opensearch':
                expected['bootstrapImage'] = images['BOOTSTRAP_IMAGE']
            packaged_images = []
            for component in definition['components']:
                packaged_images += component.get('images', [])
                for chart in component.get('charts', []):
                    if chart['namespace'] != namespace:
                        raise ValueError(f'{name}: unresolved or incorrect chart namespace')
            if set(packaged_images) != set(expected.values()):
                raise ValueError(f'{name}: packaged image inventory differs from lock')
            for ref, count in verify_sboms(archive, set(expected.values())).items():
                print(f'{name}: {ref} has {count} SBOM artifacts')
            with tarfile.open(fileobj=io.BytesIO(archive.extractfile(f'components/{name}.tar').read())) as component:
                values = [m for m in component.getmembers() if m.isfile() and '/values/' in m.name]
                if len(values) != 1 or yaml_json(component.extractfile(values[0]).read()) != expected:
                    raise ValueError(f'{name}: packaged chart image values differ from lock')
    print('Verified all packaged chart namespaces, concrete digest values, image inventories and SBOMs.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--release', type=Path, required=True)
    args = parser.parse_args()
    lock = json.loads((args.release / 'artifact-lock.json').read_text())
    verify_packages(args.release / 'packages', lock['version'], lock['namespace'], lock['images'])


if __name__ == '__main__':
    main()
