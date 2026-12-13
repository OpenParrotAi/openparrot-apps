#!/usr/bin/env python3
"""Linux-hosted MinGW-w64 cross-build, PE import allowlist, and Authenticode verification."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile
import urllib.request

WINDOWS_TARGET = 'x86_64-pc-windows-gnu'
NSIS_TAURI_UTILS_VERSION = '0.5.3'
NSIS_TAURI_UTILS_URL = (
    'https://github.com/tauri-apps/nsis-tauri-utils/releases/download/'
    f'nsis_tauri_utils-v{NSIS_TAURI_UTILS_VERSION}/nsis_tauri_utils.dll'
)
NSIS_TAURI_UTILS_SHA256 = '5ba143b5db4a87d32d6e7802e033330aae56cbceabe0d1e3ba41948385ad4709'
NSIS_TAURI_UTILS_SHA1 = '75197fee3c6a814fe035788d1c34ead39349b860'
PREINSTALLED_NSIS_PLUGIN = Path('/usr/local/share/openparrot-tauri/nsis_tauri_utils.dll')

REQUIRED_TOOLS = (
    'x86_64-w64-mingw32-gcc',
    'x86_64-w64-mingw32-windres',
    'x86_64-w64-mingw32-objdump',
    'makensis',
    'osslsigncode',
)

# Explicit allowlist of standard Windows OS system DLLs plus the Tauri-bundled
# WebView2 loader. Any unexpected MinGW runtime DLL (such as libgcc_s_seh-1.dll,
# libwinpthread-1.dll, or libstdc++-6.dll) fails the build immediately.
ALLOWED_WINDOWS_DLLS = frozenset({
    'advapi32.dll',
    'bcrypt.dll',
    'bcryptprimitives.dll',
    'cfgmgr32.dll',
    'combase.dll',
    'comctl32.dll',
    'comdlg32.dll',
    'crypt32.dll',
    'd2d1.dll',
    'd3d11.dll',
    'dbghelp.dll',
    'dwmapi.dll',
    'dwrite.dll',
    'dxgi.dll',
    'gdi32.dll',
    'gdiplus.dll',
    'imm32.dll',
    'iphlpapi.dll',
    'kernel32.dll',
    'msimg32.dll',
    'msvcrt.dll',
    'ncrypt.dll',
    'netapi32.dll',
    'ntdll.dll',
    'ole32.dll',
    'oleacc.dll',
    'oleaut32.dll',
    ' opengl32.dll'.strip(),
    'powrprof.dll',
    'propsys.dll',
    'psapi.dll',
    'rpcrt4.dll',
    'runtimeobject.dll',
    'secur32.dll',
    'setupapi.dll',
    'shell32.dll',
    'shcore.dll',
    'shlwapi.dll',
    'ucrtbase.dll',
    'uiautomationcore.dll',
    'urlmon.dll',
    'user32.dll',
    'userenv.dll',
    'uxtheme.dll',
    'version.dll',
    'webview2loader.dll',
    'winhttp.dll',
    'wininet.dll',
    'winmm.dll',
    'winspool.drv',
    'ws2_32.dll',
    'wtsapi32.dll',
})
API_SET_DLL_PATTERN = re.compile(r'^(?:api|ext)-ms-win-[a-z0-9-]+-l\d+-\d+-\d+\.dll$')


def _verify_plugin_bytes(data: bytes) -> None:
    if (hashlib.sha256(data).hexdigest() != NSIS_TAURI_UTILS_SHA256
            or hashlib.sha1(data).hexdigest() != NSIS_TAURI_UTILS_SHA1):
        raise ValueError('Tauri NSIS helper plugin hash mismatch')


def _reject_symlink_ancestry(path: Path, stop: Path | None = None) -> None:
    current = path
    while True:
        if current.is_symlink():
            raise ValueError(f'Refusing symlink path: {current}')
        if stop is not None and current == stop:
            break
        if current.parent == current:
            break
        current = current.parent


def resolve_cache_home(cache_home: Path | None = None) -> Path:
    if cache_home is not None:
        return Path(cache_home)
    xdg = os.environ.get('XDG_CACHE_HOME')
    if xdg:
        return Path(xdg)
    home = os.environ.get('HOME')
    if not home:
        raise ValueError('XDG_CACHE_HOME or HOME is required to locate the Tauri NSIS cache')
    return Path(home) / '.cache'


def stage_nsis_plugin(
    *,
    download: bool = False,
    cache_home: Path | None = None,
    preinstalled: Path = PREINSTALLED_NSIS_PLUGIN,
) -> Path:
    base = resolve_cache_home(cache_home)
    destination = base / 'tauri/NSIS/Plugins/x86-unicode/additional/nsis_tauri_utils.dll'
    _reject_symlink_ancestry(destination)
    if destination.is_file():
        _verify_plugin_bytes(destination.read_bytes())
        return destination

    if preinstalled.exists():
        if preinstalled.is_symlink() or not preinstalled.is_file():
            raise ValueError('Preinstalled Tauri NSIS plugin must be a regular file')
        data = preinstalled.read_bytes()
        _verify_plugin_bytes(data)
    elif download:
        if not NSIS_TAURI_UTILS_URL.startswith('https://github.com/tauri-apps/nsis-tauri-utils/'):
            raise ValueError('Unexpected NSIS plugin source URL')
        request = urllib.request.Request(NSIS_TAURI_UTILS_URL, method='GET')
        with urllib.request.urlopen(request, timeout=45) as response:
            data = response.read(8 * 1024 * 1024 + 1)
        if len(data) > 8 * 1024 * 1024:
            raise ValueError('Downloaded NSIS plugin exceeds size bound')
        _verify_plugin_bytes(data)
    else:
        raise ValueError(
            'Pinned Tauri NSIS plugin is missing from cache and preinstalled image path; '
            'run scripts/check-windows-cross-toolchain.sh --download-nsis-plugin locally'
        )

    destination.parent.mkdir(parents=True, exist_ok=True)
    _reject_symlink_ancestry(destination)
    with tempfile.NamedTemporaryFile(dir=destination.parent, prefix='.nsis-plugin-', delete=False) as staged:
        staged.write(data)
        staged_path = Path(staged.name)
    staged_path.chmod(0o644)
    staged_path.replace(destination)
    return destination


def pe_security_directory(path: Path) -> tuple[int, int]:
    """Return (virtual_address, size) of IMAGE_DIRECTORY_ENTRY_SECURITY for a PE32/PE32+ file."""
    path = Path(path)
    if path.is_symlink() or not path.is_file():
        raise ValueError('PE verification requires a regular non-symlink file')
    with path.open('rb') as stream:
        dos = stream.read(64)
        if len(dos) < 64 or dos[:2] != b'MZ':
            raise ValueError('Not a valid Windows PE executable (missing MZ header)')
        pe_offset = struct.unpack_from('<I', dos, 0x3C)[0]
        if pe_offset < 64 or pe_offset > 16 * 1024 * 1024:
            raise ValueError('Invalid PE header offset')
        stream.seek(pe_offset)
        pe_header = stream.read(24 + 240)
    if len(pe_header) < 24 + 96 or pe_header[:4] != b'PE\x00\x00':
        raise ValueError('Not a valid Windows PE executable (missing PE signature)')
    optional_size = struct.unpack_from('<H', pe_header, 20)[0]
    optional = pe_header[24:24 + optional_size]
    if len(optional) < 96:
        raise ValueError('Truncated PE optional header')
    magic = struct.unpack_from('<H', optional, 0)[0]
    if magic == 0x10B:  # PE32
        rva_count_offset = 92
        data_dir_offset = 96
    elif magic == 0x20B:  # PE32+
        if len(optional) < 112:
            raise ValueError('Truncated PE32+ optional header')
        rva_count_offset = 108
        data_dir_offset = 112
    else:
        raise ValueError('Unsupported PE optional header magic')
    num_dirs = struct.unpack_from('<I', optional, rva_count_offset)[0]
    security_entry_offset = data_dir_offset + 4 * 8  # Index 4: IMAGE_DIRECTORY_ENTRY_SECURITY
    if num_dirs <= 4 or len(optional) < security_entry_offset + 8:
        return (0, 0)
    return struct.unpack_from('<II', optional, security_entry_offset)


def is_allowed_windows_dll(name: str) -> bool:
    normalized = name.strip().lower()
    return normalized in ALLOWED_WINDOWS_DLLS or API_SET_DLL_PATTERN.fullmatch(normalized) is not None


def parse_objdump_imports(text: str) -> list[str]:
    imports = []
    for line in text.splitlines():
        match = re.match(r'^\s*DLL Name:\s*(\S+)\s*$', line)
        if match:
            imports.append(match.group(1).lower())
    return sorted(set(imports))


def verify_pe_imports(binary: Path, *, objdump: str = 'x86_64-w64-mingw32-objdump') -> list[str]:
    binary = Path(binary)
    pe_security_directory(binary)
    result = subprocess.run(
        [objdump, '-p', str(binary)],
        check=True,
        capture_output=True,
        text=True,
        timeout=60,
    )
    imports = parse_objdump_imports(result.stdout)
    if 'kernel32.dll' not in imports:
        raise ValueError('PE import table is missing kernel32.dll')
    disallowed = [dll for dll in imports if not is_allowed_windows_dll(dll)]
    if disallowed:
        raise ValueError('Disallowed Windows DLL imports: ' + ', '.join(disallowed))
    return imports


def verify_authenticode(installer: Path, mode: str, *, ca_file: Path | None = None) -> str:
    if mode not in ('signed', 'unsigned'):
        raise ValueError('windowsSigning must be signed or unsigned')
    installer = Path(installer)
    sec_offset, sec_size = pe_security_directory(installer)
    command = ['osslsigncode', 'verify']
    if ca_file is not None:
        command.extend(['-CAfile', str(ca_file)])
    command.extend(['-in', str(installer)])
    result = subprocess.run(command, capture_output=True, text=True, timeout=60)
    combined = (result.stdout or '') + '\n' + (result.stderr or '')

    if mode == 'unsigned':
        if sec_offset != 0 or sec_size != 0:
            raise ValueError('Installer contains an embedded Authenticode signature under unsigned policy')
        if result.returncode == 0 or 'No signature found' not in combined:
            raise ValueError('Unsigned installer verification did not confirm absence of signature')
        return 'NotSigned'

    if sec_offset == 0 or sec_size == 0:
        raise ValueError('Signed policy requires an embedded Authenticode signature')
    if result.returncode != 0 or 'Signature verification: ok' not in combined:
        raise ValueError('Installer Authenticode signature verification failed')
    return 'Valid'


def verify_toolchain(*, download_plugin: bool = False) -> dict:
    missing = [tool for tool in REQUIRED_TOOLS if shutil.which(tool) is None]
    if missing:
        raise ValueError('Missing Windows cross-compilation tools: ' + ', '.join(missing))
    installed_targets = subprocess.check_output(
        ['rustup', 'target', 'list', '--installed'],
        text=True,
        timeout=30,
    ).splitlines()
    if WINDOWS_TARGET not in {line.strip() for line in installed_targets}:
        raise ValueError(f'Missing Rust target {WINDOWS_TARGET}; run: rustup target add {WINDOWS_TARGET}')
    plugin = stage_nsis_plugin(download=download_plugin)
    return {
        'target': WINDOWS_TARGET,
        'tools_verified': list(REQUIRED_TOOLS),
        'nsis_plugin': str(plugin),
        'nsis_plugin_sha256': NSIS_TAURI_UTILS_SHA256,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        '--download-nsis-plugin',
        action='store_true',
        help='Download and hash-verify the pinned Tauri NSIS plugin if not preinstalled',
    )
    args = parser.parse_args()
    print(json.dumps(verify_toolchain(download_plugin=args.download_nsis_plugin), indent=2))


if __name__ == '__main__':
    main()
