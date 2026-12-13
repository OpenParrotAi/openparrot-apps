"""Developer ID signing with concrete, profile-authorized entitlements."""
import base64
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import secrets
import shlex
import subprocess
import tempfile
from xml.parsers.expat import ExpatError


CODESIGN = "/usr/bin/codesign"
CODESIGN_DIAGNOSTICS = (
    "unable to build chain to self-signed root",
    "User interaction is not allowed",
    "errSecInteractionNotAllowed",
    "no identity found",
    "The specified item could not be found in the keychain",
    "The specified keychain could not be found",
    "bundle format unrecognized, invalid, or unsuitable",
    "errSecInternalComponent",
)
REQUIRED_ENTITLEMENTS = (
    "com.apple.security.app-sandbox",
    "com.apple.security.network.client",
    "com.apple.security.files.user-selected.read-write",
)


def required(name):
    value = os.environ.get(name)
    if not value:
        raise ValueError("Missing signing configuration: " + name)
    return value


def profile_entitlements(profile, identity, certificate_sha1, now=None):
    match = re.fullmatch(r"Developer ID Application: .+ \(([A-Z0-9]{10})\)", identity)
    if not match:
        raise ValueError("A Developer ID Application signing identity is required")
    team = match[1]
    entitlement = profile.get("Entitlements", {})
    expiry = profile.get("ExpirationDate")
    if not isinstance(expiry, datetime) or expiry.replace(tzinfo=timezone.utc) <= (now or datetime.now(timezone.utc)):
        raise ValueError("Developer ID provisioning profile is expired")
    if (team not in profile.get("TeamIdentifier", [])
            or entitlement.get("com.apple.developer.team-identifier") != team):
        raise ValueError("Provisioning profile team differs from signing certificate")
    if (profile.get("ProvisionsAllDevices") is not True or profile.get("ProvisionedDevices")
            or entitlement.get("get-task-allow") or entitlement.get("com.apple.security.get-task-allow")
            or not set(profile.get("Platform", [])) & {"OSX", "macOS"}):
        raise ValueError("A macOS Developer ID distribution profile is required")
    prefixes = profile.get("ApplicationIdentifierPrefix", [])
    app_id = entitlement.get("com.apple.application-identifier", "")
    if not any(app_id == prefix + ".ai.openparrot.app" for prefix in prefixes):
        raise ValueError("Provisioning profile must authorize ai.openparrot.app explicitly")
    if not any(hashlib.sha1(cert).hexdigest().upper() == certificate_sha1.upper()
               for cert in profile.get("DeveloperCertificates", [])):
        raise ValueError("Provisioning profile does not authorize the signing certificate")
    groups = entitlement.get("keychain-access-groups", [])
    prefix = app_id.removesuffix("ai.openparrot.app")
    if app_id not in groups and prefix + "*" not in groups:
        raise ValueError("Provisioning profile does not authorize the app keychain group")
    return {"com.apple.security.app-sandbox": True, "com.apple.security.network.client": True,
            "com.apple.security.files.user-selected.read-write": True,
            "com.apple.application-identifier": app_id,
            "com.apple.developer.team-identifier": team, "keychain-access-groups": [app_id]}


def run(*args, **kwargs):
    # Do not surface command arguments containing signing passwords on failure.
    result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, **kwargs)
    if result.returncode:
        if args[0] == CODESIGN:
            stderr = result.stderr.lower()
            detail = next((message for message in CODESIGN_DIAGNOSTICS if message.lower().encode() in stderr),
                          "unclassified signing error")
            raise ValueError(f"Apple codesign failed (exit {result.returncode}): {detail}")
        raise ValueError("Apple signing command failed: " + args[0])
    return result.stdout


def read_profile(path, keychain):
    # The CMS decoder imports embedded certificates into its target keychain.
    try:
        return plistlib.loads(run("security", "cms", "-D", "-k", keychain, "-i", str(path)))
    except (ValueError, ExpatError) as error:
        raise ValueError("Could not decode the Developer ID provisioning profile in the signing keychain") from error


def probe_signing_identity(keychain, certificate):
    probe = Path(keychain).with_name("codesign-probe")
    try:
        # Match the release architecture without inheriting Apple platform code signatures.
        run("xcrun", "clang", "-arch", "arm64", "-x", "c", "-", "-o", str(probe),
            input=b"int main(void) { return 0; }\n")
        run(CODESIGN, "--force", "--sign", certificate, "--keychain", keychain, "--timestamp=none", str(probe))
        run(CODESIGN, "--verify", "--strict", str(probe))
    except ValueError as error:
        raise ValueError(f"Developer ID signing probe failed in the temporary keychain: {error}") from None
    finally:
        probe.unlink(missing_ok=True)


def tauri_signing_environment(environment, keychain, certificate):
    # Tauri CLI 2.12 signs with `codesign --force -s <identity>`. Keep its
    # bundle and notarization order while directing those calls to our keychain.
    directory = Path(keychain).parent / "bin"
    directory.mkdir(mode=0o700)
    wrapper = directory / "codesign"
    quote = shlex.quote
    wrapper.write_text(f"""#!/bin/sh
set -eu
identity={quote(certificate)}
keychain={quote(keychain)}
if [ "$#" -ge 3 ] && [ "$1" = --force ] && [ "$2" = -s ] && [ "$3" = "$identity" ]; then
    shift 3
    for argument do
        case "$argument" in
            --keychain|--keychain=*|-s*|--sign|--sign=*)
                echo "Unexpected signing option in Tauri codesign call" >&2
                exit 2 ;;
        esac
    done
    exec {quote(CODESIGN)} --force -s "$identity" --keychain "$keychain" "$@"
fi
for argument do
    case "$argument" in
        -s*|--sign|--sign=*)
            echo "Unexpected Tauri codesign identity or signing arguments" >&2
            exit 2 ;;
    esac
done
exec {quote(CODESIGN)} "$@"
""")
    wrapper.chmod(0o700)
    return dict(environment, APPLE_SIGNING_IDENTITY=certificate,
                PATH=os.pathsep.join((str(directory), environment.get("PATH") or os.defpath)))


@contextmanager
def signing(*, notarization=True):
    identity = required("APPLE_SIGNING_IDENTITY")
    if not identity.startswith("Developer ID Application: "):
        raise ValueError("A Developer ID Application certificate is required")
    certificate_password = required("APPLE_CERTIFICATE_PASSWORD")
    files = [("APPLE_CERTIFICATE", "certificate.p12"),
             ("APPLE_DEVELOPER_ID_PROFILE_BASE64", "profile.provisionprofile")]
    if notarization:
        required("APPLE_API_KEY")
        required("APPLE_API_ISSUER")
        files.append(("APPLE_API_PRIVATE_KEY_BASE64", "api.p8"))
    with tempfile.TemporaryDirectory(prefix="openparrot-signing-") as temporary:
        directory = Path(temporary)
        directory.chmod(0o700)
        for name, filename in files:
            target = directory / filename
            with target.open("xb") as output:
                target.chmod(0o600)
                output.write(base64.b64decode(required(name), validate=True))
        keychain = str(directory / "signing.keychain-db")
        password = secrets.token_hex(32)
        previous = re.findall(r'"([^"]+)"', run("security", "list-keychains", "-d", "user").decode())
        created = False
        try:
            run("security", "create-keychain", "-p", password, keychain)
            created = True
            run("security", "set-keychain-settings", "-lut", "21600", keychain)
            run("security", "unlock-keychain", "-p", password, keychain)
            run("security", "import", str(directory / "certificate.p12"), "-k", keychain,
                "-P", certificate_password, "-T", CODESIGN)
            run("security", "set-key-partition-list", "-S", "apple-tool:,apple:,codesign:",
                "-s", "-k", password, keychain)
            run("security", "list-keychains", "-d", "user", "-s", keychain, *previous)
            identities = run("security", "find-identity", "-v", "-p", "codesigning", keychain).decode()
            matches = re.findall(r'([A-Fa-f0-9]{40}) "' + re.escape(identity) + '"', identities)
            if len(matches) != 1:
                raise ValueError("Expected one valid Developer ID identity with private key")
            profile = read_profile(directory / "profile.provisionprofile", keychain)
            entitlements = profile_entitlements(profile, identity, matches[0])
            entitlements_path = directory / "entitlements.plist"
            entitlements_path.write_bytes(plistlib.dumps(entitlements))
            entitlements_path.chmod(0o600)
            run("plutil", "-lint", str(entitlements_path))
            environment = dict(os.environ)
            if notarization:
                environment["APPLE_API_KEY_PATH"] = str(directory / "api.p8")
            environment.pop("APPLE_CERTIFICATE", None)
            environment.pop("APPLE_CERTIFICATE_PASSWORD", None)
            config = {"signingIdentity": matches[0], "hardenedRuntime": True,
                      "entitlements": str(entitlements_path),
                      "files": {"embedded.provisionprofile": str(directory / "profile.provisionprofile")}}
            yield config, environment, entitlements, matches[0], keychain
        finally:
            if created:
                try:
                    run("security", "list-keychains", "-d", "user", "-s", *previous)
                finally:
                    run("security", "delete-keychain", keychain)


def signed_entitlements(app):
    result = subprocess.run(["codesign", "-d", "--entitlements", ":-", str(app)], capture_output=True)
    if result.returncode or b"invalid entitlements" in result.stderr.lower():
        raise ValueError("Invalid signed entitlements")
    try:
        actual = plistlib.loads(result.stdout)
    except (ValueError, ExpatError) as error:
        raise ValueError("Invalid signed entitlements") from error
    if (not isinstance(actual, dict)
            or any(actual.get(key) is not True for key in REQUIRED_ENTITLEMENTS)
            or "$" in plistlib.dumps(actual).decode()
            or actual.get("get-task-allow") or actual.get("com.apple.security.get-task-allow")):
        raise ValueError("Invalid release entitlements")
    return actual


def verify(app, target, expected_entitlements=None, certificate_sha1=None, *, keychain):
    app = Path(app)
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    if info.get("CFBundleIdentifier") != "ai.openparrot.app":
        raise ValueError("Application bundle identifier mismatch")
    binary = app / "Contents/MacOS" / info["CFBundleExecutable"]
    expected_arch = "arm64" if target == "aarch64-apple-darwin" else "x86_64"
    if run("lipo", "-archs", str(binary)).decode().strip() != expected_arch:
        raise ValueError("Application architecture mismatch")
    run("file", str(binary))
    run("codesign", "--verify", "--deep", "--strict", str(app))
    details = subprocess.run(["codesign", "-dv", "--verbose=4", str(app)], capture_output=True, check=True).stderr.decode()
    if "Authority=Developer ID Application:" not in details or "runtime" not in details or "Timestamp=" not in details:
        raise ValueError("Developer ID, hardened runtime or secure timestamp missing")
    actual = signed_entitlements(app)
    if expected_entitlements is not None and actual != expected_entitlements:
        raise ValueError("Signed entitlements differ from validated profile")
    profile = read_profile(app / "Contents/embedded.provisionprofile", keychain)
    if certificate_sha1:
        identity = re.search(r"^Authority=(Developer ID Application: .+)$", details, re.MULTILINE)[1]
        if profile_entitlements(profile, identity, certificate_sha1) != actual:
            raise ValueError("Embedded profile mismatch")
    run("xcrun", "stapler", "validate", str(app))
    assessment = subprocess.run(["spctl", "--assess", "--type", "execute", "--verbose=4", str(app)], capture_output=True)
    if assessment.returncode or b"source=Notarized Developer ID" not in assessment.stderr:
        raise ValueError("Gatekeeper did not accept Notarized Developer ID")


def notarize_dmg(path, environment):
    result = run("xcrun", "notarytool", "submit", str(path), "--key", environment["APPLE_API_KEY_PATH"],
                 "--key-id", environment["APPLE_API_KEY"], "--issuer", environment["APPLE_API_ISSUER"],
                 "--wait", "--output-format", "json", env=environment)
    status = json.loads(result)
    if status.get("status") != "Accepted":
        raise ValueError("DMG notarization rejected; inspect notarytool log for submission " + str(status.get("id")))
    run("xcrun", "stapler", "staple", str(path))
    run("xcrun", "stapler", "validate", str(path))
    run("codesign", "--verify", "--strict", str(path))


def build(target):
    if target not in {"aarch64-apple-darwin", "x86_64-apple-darwin"}:
        raise ValueError("Unsupported macOS target")
    from desktop import collect, release_config
    config_path = Path("src-tauri/tauri.release.conf.json")
    if config_path.exists():
        raise ValueError("Remove the stale generated release config before building")
    try:
        with signing() as (config, environment, entitlements, certificate, keychain):
            probe_signing_identity(keychain, certificate)
            settings = release_config()
            settings["bundle"]["macOS"] = config
            config_path.write_text(json.dumps(settings))
            tauri_environment = tauri_signing_environment(environment, keychain, certificate)
            # A DMG-only build deletes the intermediate app before verification.
            subprocess.run(["npm", "run", "tauri", "--", "build", "--target", target,
                            "--bundles", "app,dmg", "--config", str(config_path)], env=tauri_environment, check=True)
            root = Path("src-tauri/target") / target / "release/bundle"
            apps, dmgs = list(root.glob("macos/*.app")), list(root.glob("dmg/*.dmg"))
            if len(apps) != 1 or len(dmgs) != 1:
                raise ValueError("Expected exactly one app and DMG")
            verify(apps[0], target, entitlements, certificate, keychain=keychain)
            # Tauri notarizes the app; additionally notarize/staple the distributed container.
            notarize_dmg(dmgs[0], environment)
            collect(target)
    finally:
        config_path.unlink(missing_ok=True)


if __name__ == "__main__":
    with signing(notarization=False) as (_, _, _, certificate, keychain):
        probe_signing_identity(keychain, certificate)
    print("Developer ID signing and verification succeeded in the temporary keychain")
