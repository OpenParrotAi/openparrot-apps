#!/usr/bin/env python3
"""Retain exactly one AppImage and DEB with source and content evidence."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil


def collect(root: Path, commit: str):
    if not re.fullmatch(r'[a-f0-9]{40}', commit):
        raise ValueError('Expected a full source commit')
    bundle = root / 'src-tauri/target/x86_64-unknown-linux-gnu/release/bundle'
    sources = []
    for pattern in ('appimage/*.AppImage', 'deb/*.deb'):
        matches = list(bundle.glob(pattern))
        if len(matches) != 1:
            raise ValueError('Expected exactly one artifact: ' + pattern)
        source = matches[0]
        if (source.is_symlink() or not source.is_file() or source.stat().st_size == 0
                or not source.resolve().is_relative_to(bundle.resolve())):
            raise ValueError('Expected a nonempty regular artifact inside the bundle')
        sources.append(source)
    version = json.loads((root / 'package.json').read_text())['version']
    output = root / 'build-evidence'
    output.mkdir(exist_ok=False)
    artifacts = []
    for source in sources:
        destination = output / source.name
        shutil.copyfile(source, destination)
        with destination.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        artifacts.append({'name': source.name, 'bytes': destination.stat().st_size, 'sha256': digest})
    proof = {'schema': 1, 'commit': commit, 'version': version,
             'target': 'x86_64-unknown-linux-gnu', 'release_accepted': False, 'artifacts': artifacts}
    (output / 'build.json').write_text(json.dumps(proof, indent=2) + '\n')
    return proof


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--commit', required=True)
    args = parser.parse_args()
    print(json.dumps(collect(Path.cwd(), args.commit), indent=2))
