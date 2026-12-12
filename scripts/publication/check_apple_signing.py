"""Operator-only signing preflight; never builds or publishes a product."""
import argparse
import base64
from contextlib import contextmanager
import getpass
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile

import macos


@contextmanager
def credentials(assets, identity, key_id, issuer, password):
    if not re.fullmatch(r"[A-Z0-9]{10,}", key_id):
        raise ValueError("Invalid API key identifier")
    if not re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", issuer):
        raise ValueError("Invalid issuer identifier")
    values = {"APPLE_SIGNING_IDENTITY": identity, "APPLE_API_KEY": key_id,
              "APPLE_API_ISSUER": issuer, "APPLE_CERTIFICATE_PASSWORD": password}
    files = {"APPLE_CERTIFICATE": "AppleDeveloperIDApplication.p12",
             "APPLE_API_PRIVATE_KEY_BASE64": f"AuthKey_{key_id}.p8",
             "APPLE_DEVELOPER_ID_PROFILE_BASE64": "OpenParrotAIProvisioning.provisionprofile"}
    for name, filename in files.items():
        path = assets / filename
        info = path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                or not 1 <= info.st_size <= 1024 * 1024):
            raise ValueError("Unexpected signing asset type, owner or size")
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(fd, "rb") as stream:
            actual = os.fstat(stream.fileno())
            if (actual.st_dev, actual.st_ino, actual.st_size) != (info.st_dev, info.st_ino, info.st_size):
                raise ValueError("Signing asset changed during inspection")
            values[name] = base64.b64encode(stream.read(1024 * 1024 + 1)).decode()
    previous = {key: os.environ.get(key) for key in values}
    try:
        os.environ.update(values)
        yield
    finally:
        for key, value in previous.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value


def check():
    # Reuse the release helper's identity/profile checks and keychain cleanup.
    with tempfile.TemporaryDirectory(prefix="openparrot-signing-probe-") as temporary:
        directory = Path(temporary)
        directory.chmod(0o700)
        source = directory / "probe.c"
        binary = directory / "probe"
        source.write_text("int main(void) { return 0; }\n")
        macos.run("xcrun", "clang", str(source), "-o", str(binary))
        with macos.signing() as (config, _environment, entitlements, fingerprint, keychain):
            macos.run("codesign", "--force", "--sign", fingerprint, "--keychain", keychain,
                      "--identifier", "ai.openparrot.app",
                      "--options", "runtime", "--timestamp", "--entitlements", config["entitlements"], str(binary))
            macos.run("codesign", "--verify", "--strict", str(binary))
            details = subprocess.run(["codesign", "-dv", "--verbose=4", str(binary)], capture_output=True, timeout=30)
            if (details.returncode or b"Timestamp=" not in details.stderr or b"runtime" not in details.stderr
                    or ("Authority=" + config["signingIdentity"]).encode() not in details.stderr):
                raise ValueError("Probe signer, timestamp or hardened runtime mismatch")
            if macos.signed_entitlements(binary) != entitlements:
                raise ValueError("Probe entitlements mismatch")
    return {"signing_probe_passed": True, "temporary_keychain_removed": True,
            "private_key_import_and_signing_verified": True, "probe_executed": False,
            "product_built": False, "notarization_submitted": False, "release_published": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", required=True, type=Path)
    parser.add_argument("--identity", required=True)
    parser.add_argument("--key-id", required=True)
    parser.add_argument("--issuer", required=True)
    args = parser.parse_args()
    if not sys.stdin.isatty():
        raise ValueError("Run personally in a terminal for the hidden PKCS12 password prompt")
    password = getpass.getpass("Passwort der Developer-ID-.p12 (nur lokal): ")
    with credentials(args.assets, args.identity, args.key_id, args.issuer, password):
        result = check()
    print(json.dumps(result))


if __name__ == "__main__":
    try:
        main()
    except (Exception, KeyboardInterrupt) as error:
        # Never print raw exceptions, command arguments or captured keychain output.
        print(json.dumps({"result": "failed", "error_type": type(error).__name__, "secrets_printed": False}))
        raise SystemExit(1) from None
