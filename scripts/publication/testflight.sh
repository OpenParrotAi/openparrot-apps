#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
: "${APPLE_DEVELOPMENT_TEAM:?}"
: "${APPLE_DISTRIBUTION_CERTIFICATE_BASE64:?}"
: "${APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD:?}"
: "${APPLE_PROVISIONING_PROFILE_BASE64:?}"
: "${APPLE_API_KEY:?}"
: "${APPLE_API_ISSUER:?}"
: "${APPLE_API_PRIVATE_KEY_BASE64:?}"
: "${TESTFLIGHT_GROUP:?}"
: "${TESTFLIGHT_PUBLIC_LINK:?}"
if [[ -e src-tauri/tauri.release.conf.json ]]; then
    echo 'Remove the stale generated release config before building.' >&2
    exit 1
fi
work_dir=$(mktemp -d)
keychain="$work_dir/signing.keychain-db"
keychain_password=$(openssl rand -hex 24)
security list-keychains -d user > "$work_dir/original-keychains.txt"
cleanup() {
    set +e
    python3 - "$work_dir/original-keychains.txt" <<'PY'
import pathlib,shlex,subprocess,sys
subprocess.run(['security','list-keychains','-d','user','-s',*shlex.split(pathlib.Path(sys.argv[1]).read_text())],check=True)
PY
    security delete-keychain "$keychain" >/dev/null 2>&1 || true
    if [[ -n ${profile_path:-} ]]; then
        if [[ -f "$work_dir/original.mobileprovision" ]]; then
            cp "$work_dir/original.mobileprovision" "$profile_path"
        else
            rm -f -- "$profile_path"
        fi
    fi
    rm -f -- src-tauri/tauri.release.conf.json
    rm -rf -- "$work_dir"
}
trap cleanup EXIT
export OPENPARROT_SIGNING_DIR="$work_dir"
python3 - <<'PY'
import base64,os,json,pathlib
root=pathlib.Path(os.environ['OPENPARROT_SIGNING_DIR'])
for env,name in [('APPLE_DISTRIBUTION_CERTIFICATE_BASE64','certificate.p12'),('APPLE_PROVISIONING_PROFILE_BASE64','profile.mobileprovision'),('APPLE_API_PRIVATE_KEY_BASE64','api-key.p8')]:
 p=root/name;p.write_bytes(base64.b64decode(os.environ[env],validate=True));p.chmod(0o600)
release=json.load(open('release.json'))
config={'bundle':{'iOS':{'developmentTeam':os.environ['APPLE_DEVELOPMENT_TEAM'],'bundleVersion':str(release['mobile_build'])},
 'resources':{'../LICENSE':'LICENSE','../NOTICE':'NOTICE','../THIRD-PARTY-LICENSES/':'THIRD-PARTY-LICENSES/'}}}
pathlib.Path('src-tauri/tauri.release.conf.json').write_text(json.dumps(config))
PY
security create-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$keychain_password" "$keychain"
security import "$work_dir/certificate.p12" -P "$APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD" -T /usr/bin/codesign -t cert -f pkcs12 -k "$keychain"
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$keychain_password" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain" login.keychain-db
security cms -D -i "$work_dir/profile.mobileprovision" > "$work_dir/profile.plist"
profile_uuid=$(/usr/libexec/PlistBuddy -c 'Print UUID' "$work_dir/profile.plist")
[[ "$profile_uuid" =~ ^[A-Fa-f0-9-]{36}$ ]] || exit 1
profile_name=$(/usr/libexec/PlistBuddy -c 'Print Name' "$work_dir/profile.plist")
profile_path="$HOME/Library/MobileDevice/Provisioning Profiles/$profile_uuid.mobileprovision"
mkdir -p "$(dirname "$profile_path")"
if [[ -f "$profile_path" ]]; then cp "$profile_path" "$work_dir/original.mobileprovision"; fi
cp "$work_dir/profile.mobileprovision" "$profile_path"
export OPENPARROT_PROFILE_NAME="$profile_name"
python3 - <<'PY'
import os,plistlib,pathlib,datetime
root=pathlib.Path(os.environ['OPENPARROT_SIGNING_DIR'])
profile=plistlib.loads((root/'profile.plist').read_bytes())
team=os.environ['APPLE_DEVELOPMENT_TEAM']
if team not in profile.get('TeamIdentifier',[]): raise SystemExit('Provisioning profile belongs to another team')
if profile['Entitlements'].get('application-identifier')!=team+'.ai.openparrot.mobile': raise SystemExit('Provisioning profile bundle ID mismatch')
if profile['ExpirationDate']<=datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None): raise SystemExit('Provisioning profile expired')
if profile.get('ProvisionedDevices') or profile['Entitlements'].get('get-task-allow'): raise SystemExit('An App Store distribution profile is required')
options={'method':'app-store-connect','teamID':team,'signingStyle':'manual',
 'provisioningProfiles':{'ai.openparrot.mobile':os.environ['OPENPARROT_PROFILE_NAME']},'uploadSymbols':True}
(root/'ExportOptions.plist').write_bytes(plistlib.dumps(options))
PY
npm run tauri:ios -- build --target aarch64 --archive-only --ci --config src-tauri/tauri.release.conf.json
archive_path=src-tauri/gen/apple/build/openparrotai-tauri_iOS.xcarchive
xcodebuild -exportArchive -archivePath "$archive_path" -exportPath "$work_dir/export" -exportOptionsPlist "$work_dir/ExportOptions.plist"
export OPENPARROT_TESTFLIGHT_IPA="$work_dir/export/OpenParrotAI.ipa"
# Xcode derives IPA names from the product name. Accept exactly one export.
export OPENPARROT_TESTFLIGHT_IPA
OPENPARROT_TESTFLIGHT_IPA=$(python3 - <<'PY'
import os,pathlib
paths=list((pathlib.Path(os.environ['OPENPARROT_SIGNING_DIR'])/'export').glob('*.ipa'))
if len(paths)!=1: raise SystemExit('Expected exactly one signed IPA')
print(paths[0])
PY
)
bundle exec fastlane public_beta
