#!/usr/bin/env python3
"""Prepare and verify desktop bundles using the committed signing policy."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
from release import archive, windows_signing


def required(name):
    value=os.environ.get(name)
    if not value: raise ValueError('Missing signing configuration: '+name)
    return value


def release_config():
    return {'bundle':{'resources':{'../LICENSE':'LICENSE','../NOTICE':'NOTICE',
                                 '../THIRD-PARTY-LICENSES/':'THIRD-PARTY-LICENSES/'}}}


def prepare(target):
    config = release_config()
    if 'windows' in target:
        mode = windows_signing(json.loads(Path('release.json').read_text()))
        if mode == 'signed':
            thumbprint=required('WINDOWS_CERTIFICATE_THUMBPRINT')
            config['bundle']['windows']={'certificateThumbprint':thumbprint,
                                        'digestAlgorithm':'sha256','timestampUrl':'http://timestamp.digicert.com'}
        else:
            # Explicit nulls override inherited signing settings. No missing-key fallback.
            config['bundle']['windows']={'certificateThumbprint':None, 'signCommand':None}

    if 'darwin' in target:
        raise ValueError('Use desktop.py build for the complete macOS signing lifecycle')
    # Put the config beside tauri.conf.json so resource paths have the same base.
    Path('src-tauri/tauri.release.conf.json').write_text(json.dumps(config))


def collect(target):
    root=Path('src-tauri/target')/target/'release/bundle'
    output=Path('release-assets');output.mkdir(exist_ok=True)
    metadata=json.loads(Path('release.json').read_text())
    version=metadata['version']
    patterns=['nsis/*.exe'] if 'windows' in target else (['dmg/*.dmg'] if 'darwin' in target else ['appimage/*.AppImage','deb/*.deb'])
    for pattern in patterns:
        files=list(root.glob(pattern))
        if len(files)!=1: raise ValueError('Expected exactly one release bundle: '+pattern)
        file=files[0]
        if 'windows' in target:
            env=dict(os.environ,OPENPARROT_VERIFY_FILE=str(file.resolve()))
            mode = windows_signing(metadata)
            expected = 'Valid' if mode == 'signed' else 'NotSigned'
            subprocess.run(['pwsh','-NoProfile','-Command',
                '$ErrorActionPreference = "Stop"; '
                '$signature = Get-AuthenticodeSignature -LiteralPath $env:OPENPARROT_VERIFY_FILE; '
                f'if ($signature.Status.ToString() -cne "{expected}") {{ throw "Installer signing state differs from release policy" }}'],
                check=True,env=env)
            with file.open('rb') as stream:
                sha256 = hashlib.file_digest(stream, 'sha256').hexdigest()
            print(json.dumps({'windows_signing_verification': mode, 'authenticode_status': expected,
                              'version': version, 'file': file.name, 'sha256': sha256}))
        shutil.copyfile(file,output/f'OpenParrotAI-{version}-{target}{file.suffix}')
    if 'darwin' in target:
        apps=list(root.glob('macos/*.app'))
        if len(apps)!=1: raise ValueError('Expected one notarized application')
        subprocess.run(['codesign','--verify','--deep','--strict',str(apps[0])],check=True)
        subprocess.run(['xcrun','stapler','validate',str(apps[0])],check=True)
    archive(output/f'third-party-licenses-{target}.tar.gz', ['THIRD-PARTY-LICENSES','LICENSE','NOTICE'])


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command',choices=('prepare','collect','build','policy'));parser.add_argument('--target',required=True)
    args=parser.parse_args()
    if args.command == 'policy':
        mode = windows_signing(json.loads(Path('release.json').read_text()))
        print(json.dumps({'windows_signing': mode}))
        with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
            output.write('windows_signing=' + mode + '\n')
    elif args.command == 'build':
        from macos import build
        build(args.target)
    else:
        (prepare if args.command=='prepare' else collect)(args.target)
