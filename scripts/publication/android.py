#!/usr/bin/env python3
"""Build and verify an ARM64 Android release using the existing upload key."""
import base64
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
from release import archive

metadata=json.loads(Path('release.json').read_text())
required=('ANDROID_KEYSTORE_BASE64','ANDROID_KEYSTORE_PASSWORD','ANDROID_KEY_ALIAS','ANDROID_KEY_PASSWORD')
if any(not os.environ.get(key) for key in required): raise SystemExit('Android release signing secrets are missing')
key=Path(os.environ['RUNNER_TEMP'])/'android-release.jks'
key.write_bytes(base64.b64decode(os.environ['ANDROID_KEYSTORE_BASE64'],validate=True));key.chmod(0o600)
try:
    env=dict(os.environ,OPENPARROT_ANDROID_KEYSTORE=str(key),
             OPENPARROT_MOBILE_BUILD=str(metadata['mobile_build']))
    config={'bundle':{'resources':{'../LICENSE':'LICENSE','../NOTICE':'NOTICE',
                                 '../THIRD-PARTY-LICENSES/':'THIRD-PARTY-LICENSES/'}}}
    Path('src-tauri/tauri.release.conf.json').write_text(json.dumps(config))
    subprocess.run(['npm','run','tauri','--','android','build','--target','aarch64','--apk','--ci',
                    '--config','src-tauri/tauri.release.conf.json'],check=True,env=env)
    apks=list(Path('src-tauri/gen/android/app/build/outputs/apk').glob('**/*release*.apk'))
    if len(apks)!=1: raise SystemExit('Expected exactly one signed ARM64 release APK')
    signer=Path(os.environ['ANDROID_HOME'])/'build-tools/36.0.0/apksigner'
    subprocess.run([str(signer),'verify','--verbose',str(apks[0])],check=True)
    output=Path('release-assets');output.mkdir(exist_ok=True)
    shutil.copyfile(apks[0],output/f'OpenParrotAI-{metadata["version"]}-android-arm64.apk')
    archive(output/'third-party-licenses-android-arm64.tar.gz',['THIRD-PARTY-LICENSES','LICENSE','NOTICE'])
finally:
    key.unlink(missing_ok=True)
