#!/usr/bin/env python3
"""Build a versioned Helm candidate and evidence from one committed source tree."""

import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile
import tomllib
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
NUMBER = r"(?:0|[1-9][0-9]*)"
VERSION = re.compile(rf"{NUMBER}\.{NUMBER}\.{NUMBER}(?:-rc\.{NUMBER})?")


def canonical_chart(source, output):
    """Normalize Helm's wall-clock timestamps, order and gzip header."""
    with tarfile.open(source, "r:gz") as original, output.open("xb") as raw:
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as compressed:
            with tarfile.open(mode="w|", fileobj=compressed) as dest:
                for entry in sorted(original.getmembers(), key=lambda v: v.name):
                    if not entry.isfile() or not entry.name.startswith("otis/") or ".." in Path(entry.name).parts:
                        raise ValueError(f"Unexpected chart member {entry.name}")
                    member = tarfile.TarInfo(entry.name)
                    member.size = entry.size
                    member.mode = entry.mode & 0o777
                    dest.addfile(member, original.extractfile(entry))


def digest(path):
    with path.open("rb") as data:
        return hashlib.file_digest(data, "sha256").hexdigest()


def locked_packages(lock):
    if lock.name == "go.sum":
        # A /go.mod checksum covers only a manifest, not a module archive.
        packages = set()
        for line in lock.read_text().splitlines():
            module, version, _ = line.split()
            if not version.endswith("/go.mod"):
                packages.add(f"pkg:golang/{module}@{version}")
        return packages

    if lock.name == "Cargo.lock":
        with lock.open("rb") as stream:
            packages = tomllib.load(stream)["package"]
        return {f"pkg:cargo/{p['name']}@{p['version']}" for p in packages
                if p.get("source", "").startswith("registry+")}

    # Bun lockfiles allow trailing commas. Parse them as data without installing packages.
    reader = "console.log(JSON.stringify(Bun.JSONC.parse(await Bun.file(process.argv[1]).text()).packages))"
    entries = json.loads(subprocess.check_output(["bun", "--no-env-file", "-e", reader, str(lock)]))
    return {"pkg:npm/" + entry[0] for entry in entries.values() if "@workspace:" not in entry[0]}


def check_lockfiles(source, components):
    """Each lockfile must account for its own packages, even if versions overlap."""
    by_path = {}
    for component in components:
        for prop in component.get("properties", []):
            if re.fullmatch(r"syft:location:\d+:path", prop["name"]):
                by_path.setdefault(prop["value"], set()).add(unquote(component.get("purl", "")))
    for lock in [source / "backend/Cargo.lock", *sorted(source.rglob("bun.lock")),
                 *sorted(source.rglob("go.sum"))]:
        # Syft attributes Go packages to the associated module manifest.
        manifest = lock.with_name("go.mod") if lock.name == "go.sum" else lock
        path = "/" + manifest.relative_to(source).as_posix()
        missing = locked_packages(lock) - by_path.get(path, set())
        if missing:
            raise ValueError(f"Source SBOM omits packages from {path}: {', '.join(sorted(missing))}")


def inventory(path, revision, source=None):
    report = json.loads(path.read_text())
    component = report["metadata"]["component"]
    if (report.get("bomFormat") != "CycloneDX" or component.get("version") != revision
            or not report.get("components")):
        raise ValueError("Source SBOM is empty or does not match the commit")
    components = report["components"]
    if source is not None:
        check_lockfiles(source, components)
    # A metadata gap requires review. A populated field alone cannot grant redistribution.
    missing = sorted(c.get("purl") or c["name"] for c in components if not c.get("licenses"))
    return {"components": len(components), "missingLicenseMetadata": missing}


def build(version, destination):
    if not VERSION.fullmatch(version):
        raise ValueError("Expected X.Y.Z or X.Y.Z-rc.N")
    if destination.exists():
        raise FileExistsError(destination)
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    destination.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as workspace:
        scratch = Path(workspace)
        src, out = scratch / "source", scratch / "output"
        src.mkdir()
        out.mkdir()
        with (scratch / "source.tar").open("wb") as stream:
            subprocess.run(["git", "archive", revision], cwd=ROOT, stdout=stream, check=True)
        with tarfile.open(scratch / "source.tar") as archive:
            archive.extractall(src, filter="data")
        # Scan tracked inputs before Helm generates archives.
        sbom = out / "source.cdx.json"
        subprocess.run(["syft", "scan", "dir:.", "--source-name", "OTIS", "--source-version", revision,
                        "-o", f"cyclonedx-json={sbom}"], check=True, cwd=src,
                       env={**os.environ, "SYFT_CHECK_FOR_APP_UPDATE": "false",
                            "SYFT_JAVASCRIPT_INCLUDE_DEV_DEPENDENCIES": "true"})
        summary = inventory(sbom, revision, src)
        chart = "deploy/helm/otis"
        example = "deploy/helm/example.yaml"
        for command in [
            ["dependency", "build", chart, "--skip-refresh"],
            ["lint", chart, "--strict", "-n", "otis", "-f", example],
            ["package", chart, "--destination", str(scratch), "--version", version, "--app-version", version],
        ]:
            subprocess.run(["helm", *command], cwd=src, check=True)
        filename = f"otis-{version}.tgz"
        canonical_chart(scratch / filename, out / filename)
        subprocess.run(["helm", "template", "otis", str(out / filename), "-n", "otis", "-f", example],
                       cwd=src, stdout=subprocess.DEVNULL, check=True)
        metadata = {"formatVersion": 1, "version": version, "sourceCommit": revision,
                    "chartSha256": digest(out / filename), "sourceSbomSha256": digest(sbom),
                    "sourceInventory": summary,
                    "scope": "Helm candidate and source inventory. Images and UDS artifacts need separate verification."}
        (out / "candidate.json").write_text(json.dumps(metadata, indent=2) + "\n")
        manifest = "".join(f"{digest(p)}  {p.name}\n" for p in sorted(out.iterdir()))
        (out / "SHA256SUMS").write_text(manifest)
        out.rename(destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    build(args.version, args.output.resolve())
