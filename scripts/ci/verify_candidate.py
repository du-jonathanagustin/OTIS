#!/usr/bin/env python3
"""Check an OTIS Helm candidate against a trusted commit and version.

Verify the GitHub attestation on SHA256SUMS before accepting external artifacts.
"""

import argparse
import json
from pathlib import Path
import re

from release import VERSION, digest, inventory


def verify(directory, version, commit):
    if not VERSION.fullmatch(version) or not re.fullmatch("[0-9a-f]{40}", commit):
        raise ValueError("Expected a release version and a full commit SHA")
    chart = f"otis-{version}.tgz"
    files = sorted(["candidate.json", chart, "source.cdx.json"])
    expected = set(files) | {"SHA256SUMS"}
    if {p.name for p in directory.iterdir()} != expected:
        raise ValueError("Unexpected candidate file set")
    for name in expected:
        path = directory / name
        if path.is_symlink() or not path.is_file():
            raise ValueError(f"Expected a regular file for {name}")

    # Never use untrusted paths from a downloaded checksum manifest.
    hashes = {name: digest(directory / name) for name in files}
    manifest = "".join(f"{sha}  {name}\n" for name, sha in hashes.items())
    if (directory / "SHA256SUMS").read_bytes() != manifest.encode():
        raise ValueError("Incomplete or mismatched checksum manifest")

    metadata = json.loads((directory / "candidate.json").read_text())
    if (metadata.get("formatVersion") != 1 or metadata.get("version") != version
            or metadata.get("sourceCommit") != commit):
        raise ValueError("Candidate does not match the requested release")
    if (metadata.get("chartSha256") != hashes[chart]
            or metadata.get("sourceSbomSha256") != hashes["source.cdx.json"]):
        raise ValueError("Chart or source inventory differs from candidate metadata")
    if metadata.get("sourceInventory") != inventory(directory / "source.cdx.json", commit):
        raise ValueError("Source inventory summary mismatch")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--version", required=True)
    parser.add_argument("--commit", required=True)
    args = parser.parse_args()
    verify(args.directory, args.version, args.commit)
    print(f"Verified OTIS {args.version} candidate contents at {args.commit}")
