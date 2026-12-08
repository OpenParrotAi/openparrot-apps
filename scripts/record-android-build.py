#!/usr/bin/env python3
"""Retain one ARM64 debug APK with exact source and content evidence."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import zipfile


def collect(root: Path, commit: str):
    if not re.fullmatch(r'[a-f0-9]{40}', commit):
        raise ValueError('Expected a full source commit')
    bundle = root / 'src-tauri/gen/android/app/build/outputs/apk'
    matches = list(bundle.glob('**/*debug*.apk'))
    if len(matches) != 1:
        raise ValueError('Expected exactly one debug APK')
    source = matches[0]
    if (source.is_symlink() or not source.is_file() or source.stat().st_size == 0
            or not source.resolve().is_relative_to(bundle.resolve())):
        raise ValueError('Expected a nonempty regular APK inside the build output')
    with zipfile.ZipFile(source) as archive:
        members = archive.namelist()
        abis = {name.split('/')[1] for name in members
                if name.startswith('lib/') and name.endswith('.so') and len(name.split('/')) == 3}
        if (abis != {'arm64-v8a'} or 'AndroidManifest.xml' not in members
                or len(members) != len(set(members))):
            raise ValueError('Expected an APK containing only ARM64 native libraries and a manifest')
    output = root / 'build-evidence'
    output.mkdir(exist_ok=False)
    destination = output / source.name
    shutil.copyfile(source, destination)
    with destination.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    proof = {'schema': 1, 'commit': commit,
             'version': json.loads((root / 'package.json').read_text())['version'],
             'target': 'aarch64-linux-android', 'build_type': 'debug',
             'release_accepted': False, 'device_tested': False,
             'artifacts': [{'name': source.name, 'bytes': destination.stat().st_size,
                            'sha256': digest, 'native_abis': sorted(abis)}]}
    (output / 'build.json').write_text(json.dumps(proof, indent=2) + '\n')
    return proof


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--commit', required=True)
    args = parser.parse_args()
    print(json.dumps(collect(Path.cwd(), args.commit), indent=2))
