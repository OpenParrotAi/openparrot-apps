#!/usr/bin/env python3
"""Prepare and verify desktop bundles using the committed signing policy."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

from release import archive, windows_signing
from sign_windows import required_secret, validated_pfx_bytes, validated_timestamp_url
from windows_cross import (
    PREINSTALLED_NSIS_PLUGIN,
    WINDOWS_TARGET,
    stage_nsis_plugin,
    verify_authenticode,
    verify_pe_imports,
)


def release_config():
    return {'bundle': {'resources': {'../LICENSE': 'LICENSE', '../NOTICE': 'NOTICE',
                                     '../THIRD-PARTY-LICENSES/': 'THIRD-PARTY-LICENSES/'}}}


def prepare(target):
    config = release_config()
    if 'windows' in target:
        if target != WINDOWS_TARGET:
            raise ValueError(f'Unsupported Windows release target: {target} (expected {WINDOWS_TARGET})')
        mode = windows_signing(json.loads(Path('release.json').read_text()))
        if mode == 'signed':
            validated_pfx_bytes()
            required_secret('WINDOWS_CERTIFICATE_PASSWORD')
            validated_timestamp_url()
            signer = Path(__file__).resolve().with_name('sign_windows.py')
            config['bundle']['windows'] = {
                'certificateThumbprint': None,
                'signCommand': {'cmd': sys.executable, 'args': [str(signer), '%1']},
            }
        else:
            # Explicit nulls override inherited signing settings. No missing-key fallback.
            config['bundle']['windows'] = {'certificateThumbprint': None, 'signCommand': None}
        if (os.environ.get('XDG_CACHE_HOME') or os.environ.get('HOME')) and PREINSTALLED_NSIS_PLUGIN.is_file():
            stage_nsis_plugin(download=False)

    if 'darwin' in target:
        raise ValueError('Use desktop.py build for the complete macOS signing lifecycle')
    # Put the config beside tauri.conf.json so resource paths have the same base.
    Path('src-tauri/tauri.release.conf.json').write_text(json.dumps(config))


def collect(target):
    if 'windows' in target and target != WINDOWS_TARGET:
        raise ValueError(f'Unsupported Windows release target: {target} (expected {WINDOWS_TARGET})')
    target_root = Path('src-tauri/target') / target / 'release'
    root = target_root / 'bundle'
    output = Path('release-assets')
    output.mkdir(exist_ok=True)
    metadata = json.loads(Path('release.json').read_text())
    version = metadata['version']
    if 'windows' in target:
        executable = target_root / 'openparrotai-tauri.exe'
        if not executable.is_file() or executable.is_symlink():
            raise ValueError('Missing built Windows application binary for PE import verification')
        verified_imports = verify_pe_imports(executable)
    patterns = (
        ['nsis/*.exe']
        if 'windows' in target
        else (['dmg/*.dmg'] if 'darwin' in target else ['appimage/*.AppImage', 'deb/*.deb'])
    )
    for pattern in patterns:
        files = list(root.glob(pattern))
        if len(files) != 1:
            raise ValueError('Expected exactly one release bundle: ' + pattern)
        file = files[0]
        if 'windows' in target:
            mode = windows_signing(metadata)
            status = verify_authenticode(file, mode)
            with file.open('rb') as stream:
                sha256 = hashlib.file_digest(stream, 'sha256').hexdigest()
            print(json.dumps({
                'windows_signing_verification': mode,
                'authenticode_status': status,
                'version': version,
                'file': file.name,
                'sha256': sha256,
                'verified_dll_imports': verified_imports,
            }))
        shutil.copyfile(file, output / f'OpenParrotAI-{version}-{target}{file.suffix}')
    if 'darwin' in target:
        apps = list(root.glob('macos/*.app'))
        if len(apps) != 1:
            raise ValueError('Expected one notarized application')
        subprocess.run(['codesign', '--verify', '--deep', '--strict', str(apps[0])], check=True)
        subprocess.run(['xcrun', 'stapler', 'validate', str(apps[0])], check=True)
    archive(output / f'third-party-licenses-{target}.tar.gz', ['THIRD-PARTY-LICENSES', 'LICENSE', 'NOTICE'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('prepare', 'collect', 'build', 'policy'))
    parser.add_argument('--target', required=True)
    args = parser.parse_args()
    if args.command == 'policy':
        if 'windows' in args.target and args.target != WINDOWS_TARGET:
            raise ValueError(f'Unsupported Windows release target: {args.target}')
        mode = windows_signing(json.loads(Path('release.json').read_text()))
        print(json.dumps({'windows_signing': mode}))
        with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as output:
            output.write('windows_signing=' + mode + '\n')
    elif args.command == 'build':
        from macos import build
        build(args.target)
    else:
        (prepare if args.command == 'prepare' else collect)(args.target)
