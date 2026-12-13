#!/usr/bin/env python3
"""Sign a Windows PE executable or DLL on Linux using osslsigncode."""
from __future__ import annotations

import argparse
import base64
import binascii
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import urllib.parse

from windows_cross import pe_security_directory

DEFAULT_TIMESTAMP_URL = 'https://timestamp.digicert.com'


def required_secret(name: str) -> str:
    value = os.environ.get(name, '')
    if not value:
        raise ValueError('Missing signing configuration: ' + name)
    return value


def validated_pfx_bytes() -> bytes:
    encoded = required_secret('WINDOWS_CERTIFICATE_BASE64')
    try:
        raw = base64.b64decode(encoded, validate=True)
    except binascii.Error:
        raise ValueError('WINDOWS_CERTIFICATE_BASE64 is not valid Base64') from None
    if len(raw) < 64 or len(raw) > 2 * 1024 * 1024:
        raise ValueError('WINDOWS_CERTIFICATE_BASE64 decoded size is invalid')
    return raw


def validated_timestamp_url() -> str:
    url = os.environ.get('WINDOWS_TIMESTAMP_URL', DEFAULT_TIMESTAMP_URL).strip()
    parsed = urllib.parse.urlsplit(url)
    if (parsed.scheme != 'https' or not parsed.hostname
            or parsed.username or parsed.password or parsed.fragment):
        raise ValueError('WINDOWS_TIMESTAMP_URL must be an HTTPS URL without credentials')
    return url


def _scrub_and_unlink(path: Path) -> None:
    try:
        if path.is_file() and not path.is_symlink():
            size = path.stat().st_size
            with path.open('r+b') as handle:
                handle.write(b'\x00' * size)
                handle.flush()
                os.fsync(handle.fileno())
        path.unlink(missing_ok=True)
    except OSError:
        pass


def sign_file(target: Path) -> None:
    target = Path(target)
    if target.is_symlink() or not target.is_file():
        raise ValueError('Signing target must be an existing regular file')
    pe_security_directory(target)
    pfx_bytes = validated_pfx_bytes()
    password = required_secret('WINDOWS_CERTIFICATE_PASSWORD')
    timestamp_url = validated_timestamp_url()

    temp_dir = Path(tempfile.mkdtemp(prefix='openparrot-winsign-'))
    os.chmod(temp_dir, 0o700)
    pfx_path = temp_dir / 'identity.pfx'
    pass_path = temp_dir / 'pass.txt'
    signed_path = temp_dir / ('signed-' + target.name)
    try:
        for secret_path, payload in ((pfx_path, pfx_bytes), (pass_path, (password + '\n').encode('utf-8'))):
            fd = os.open(secret_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            with os.fdopen(fd, 'wb') as stream:
                os.fchmod(stream.fileno(), 0o600)
                stream.write(payload)
                stream.flush()

        command = [
            'osslsigncode', 'sign',
            '-pkcs12', str(pfx_path),
            '-readpass', str(pass_path),
            '-h', 'sha256',
            '-n', 'OpenParrotAI',
            '-ts', timestamp_url,
            '-in', str(target),
            '-out', str(signed_path),
        ]
        result = subprocess.run(command, capture_output=True, text=True, timeout=120)
        if result.returncode != 0:
            raise RuntimeError('osslsigncode failed to sign ' + target.name)
        sec_offset, sec_size = pe_security_directory(signed_path)
        if sec_offset == 0 or sec_size == 0:
            raise RuntimeError('Signed output is missing an Authenticode certificate table')
        mode = target.stat().st_mode & 0o777
        shutil.copyfile(signed_path, target)
        target.chmod(mode)
    finally:
        _scrub_and_unlink(pfx_path)
        _scrub_and_unlink(pass_path)
        _scrub_and_unlink(signed_path)
        shutil.rmtree(temp_dir, ignore_errors=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('binary', type=Path, help='PE executable or DLL to sign in place')
    args = parser.parse_args()
    sign_file(args.binary)


if __name__ == '__main__':
    main()
