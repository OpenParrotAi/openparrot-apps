import base64
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import struct
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parents[1]))
import desktop
from release import windows_signing
import sign_windows
import windows_cross


def synthetic_pe64(*, security_rva: int = 0, security_size: int = 0) -> bytes:
    """Build a minimal valid PE32+ header with configurable security data directory."""
    pe_offset = 0x80
    dos = bytearray(pe_offset)
    dos[:2] = b'MZ'
    struct.pack_into('<I', dos, 0x3C, pe_offset)

    optional = bytearray(240)
    struct.pack_into('<H', optional, 0, 0x20B)  # PE32+
    struct.pack_into('<I', optional, 108, 16)   # NumberOfRvaAndSizes
    struct.pack_into('<II', optional, 112 + 4 * 8, security_rva, security_size)

    coff = struct.pack('<4sHHIIIHH', b'PE\x00\x00', 0x8664, 0, 0, 0, 0, len(optional), 0x0022)
    return bytes(dos + coff + optional)


class WindowsSigningPolicyTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.chdir = contextlib.chdir(self.root)
        self.chdir.__enter__()
        self.addCleanup(self.chdir.__exit__, None, None, None)
        (self.root / 'src-tauri').mkdir()
        self.metadata('unsigned')

    def metadata(self, mode):
        value = {'version': '0.9.1'}
        if mode is not None:
            value['windowsSigning'] = mode
        (self.root / 'release.json').write_text(json.dumps(value))

    def valid_signing_env(self):
        return {
            'WINDOWS_CERTIFICATE_BASE64': base64.b64encode(b'0' * 128).decode('ascii'),
            'WINDOWS_CERTIFICATE_PASSWORD': 'test-password',
        }

    def test_policy_defaults_to_signed_and_rejects_unknown_values(self):
        self.assertEqual(windows_signing({}), 'signed')
        self.assertEqual(windows_signing({'windowsSigning': 'unsigned'}), 'unsigned')
        for value in ('auto', '', None, True, [], {}):
            with self.subTest(value=value), self.assertRaises(ValueError):
                windows_signing({'windowsSigning': value})

    def test_rejects_legacy_msvc_windows_target(self):
        with self.assertRaisesRegex(ValueError, 'Unsupported Windows release target'):
            desktop.prepare('x86_64-pc-windows-msvc')
        with self.assertRaisesRegex(ValueError, 'Unsupported Windows release target'):
            desktop.collect('x86_64-pc-windows-msvc')

    def test_unsigned_prepare_needs_no_certificate_and_disables_inherited_signers(self):
        with patch.dict(os.environ, {}, clear=True):
            desktop.prepare('x86_64-pc-windows-gnu')
        config = json.loads((self.root / 'src-tauri/tauri.release.conf.json').read_text())
        self.assertEqual(config['bundle']['windows'], {'certificateThumbprint': None, 'signCommand': None})

    def test_signed_prepare_wires_osslsigncode_wrapper_and_fails_without_credentials(self):
        for mode in ('signed', None):
            self.metadata(mode)
            with patch.dict(os.environ, {}, clear=True), self.assertRaisesRegex(ValueError, 'Missing signing'):
                desktop.prepare('x86_64-pc-windows-gnu')
        self.assertFalse((self.root / 'src-tauri/tauri.release.conf.json').exists())

        self.metadata('signed')
        with patch.dict(os.environ, self.valid_signing_env(), clear=True):
            desktop.prepare('x86_64-pc-windows-gnu')
        config = json.loads((self.root / 'src-tauri/tauri.release.conf.json').read_text())
        sign_cmd = config['bundle']['windows']['signCommand']
        self.assertIsNone(config['bundle']['windows']['certificateThumbprint'])
        self.assertTrue(sign_cmd['args'][0].endswith('sign_windows.py'))
        self.assertEqual(sign_cmd['args'][1], '%1')

    def prepare_artifacts(self, *, signed: bool = False):
        release_dir = self.root / 'src-tauri/target/x86_64-pc-windows-gnu/release'
        nsis_dir = release_dir / 'bundle/nsis'
        nsis_dir.mkdir(parents=True, exist_ok=True)
        binary = release_dir / 'openparrotai-tauri.exe'
        installer = nsis_dir / 'test.exe'
        pe_bytes = synthetic_pe64(
            security_rva=0x4000 if signed else 0,
            security_size=512 if signed else 0,
        )
        binary.write_bytes(pe_bytes)
        installer.write_bytes(pe_bytes)
        return binary, installer

    def test_collection_verifies_pe_imports_and_authenticode_policy(self):
        objdump_ok = SimpleNamespace(
            returncode=0,
            stdout='  DLL Name: KERNEL32.dll\n  DLL Name: USER32.dll\n  DLL Name: WebView2Loader.dll\n',
            stderr='',
        )
        cases = (
            ('unsigned', False, 'NotSigned', SimpleNamespace(returncode=1, stdout='No signature found\n', stderr='')),
            ('signed', True, 'Valid', SimpleNamespace(returncode=0, stdout='Signature verification: ok\n', stderr='')),
        )
        for mode, signed_pe, status, verify_result in cases:
            self.metadata(mode)
            _, installer = self.prepare_artifacts(signed=signed_pe)
            output = io.StringIO()
            with patch.object(windows_cross.subprocess, 'run', side_effect=[objdump_ok, verify_result]) as run, \
                 patch.object(desktop, 'archive'), contextlib.redirect_stdout(output):
                desktop.collect('x86_64-pc-windows-gnu')
            self.assertEqual(run.call_args_list[0].args[0][0], 'x86_64-w64-mingw32-objdump')
            self.assertEqual(run.call_args_list[1].args[0][:2], ['osslsigncode', 'verify'])
            proof = json.loads(output.getvalue())
            self.assertEqual(proof['windows_signing_verification'], mode)
            self.assertEqual(proof['authenticode_status'], status)
            self.assertEqual(proof['verified_dll_imports'], ['kernel32.dll', 'user32.dll', 'webview2loader.dll'])
            self.assertEqual(len(proof['sha256']), 64)
            copied = self.root / 'release-assets/OpenParrotAI-0.9.1-x86_64-pc-windows-gnu.exe'
            self.assertEqual(copied.read_bytes(), installer.read_bytes())

    def test_disallowed_mingw_dll_import_stops_collection(self):
        self.prepare_artifacts(signed=False)
        for bad_dll in ('libgcc_s_seh-1.dll', 'libwinpthread-1.dll', 'libstdc++-6.dll', 'unknown.dll'):
            objdump_bad = SimpleNamespace(
                returncode=0,
                stdout=f'  DLL Name: KERNEL32.dll\n  DLL Name: {bad_dll}\n',
                stderr='',
            )
            with self.subTest(dll=bad_dll), \
                 patch.object(windows_cross.subprocess, 'run', return_value=objdump_bad), \
                 patch.object(desktop, 'archive') as archive:
                with self.assertRaisesRegex(ValueError, 'Disallowed Windows DLL imports'):
                    desktop.collect('x86_64-pc-windows-gnu')
                archive.assert_not_called()

    def test_embedded_signature_rejected_when_policy_is_unsigned(self):
        _, installer = self.prepare_artifacts(signed=True)
        verify_res = SimpleNamespace(returncode=1, stdout='No signature found\n', stderr='')
        with patch.object(windows_cross.subprocess, 'run', return_value=verify_res):
            with self.assertRaisesRegex(ValueError, 'embedded Authenticode signature under unsigned policy'):
                windows_cross.verify_authenticode(installer, 'unsigned')

    def test_failed_authenticode_check_stops_collection_and_archive(self):
        self.metadata('signed')
        self.prepare_artifacts(signed=True)
        objdump_ok = SimpleNamespace(returncode=0, stdout='  DLL Name: KERNEL32.dll\n', stderr='')
        verify_fail = SimpleNamespace(returncode=1, stdout='Signature verification: failed\n', stderr='')
        with patch.object(windows_cross.subprocess, 'run', side_effect=[objdump_ok, verify_fail]), \
             patch.object(desktop, 'archive') as archive, \
             self.assertRaisesRegex(ValueError, 'verification failed'):
            desktop.collect('x86_64-pc-windows-gnu')
        archive.assert_not_called()
        self.assertEqual(list((self.root / 'release-assets').iterdir()), [])

    def test_sign_windows_uses_readpass_never_exposes_password_on_cli_and_cleans_up(self):
        target = self.root / 'app.exe'
        target.write_bytes(synthetic_pe64(security_rva=0, security_size=0))
        captured_args = []

        def fake_sign(command, **kwargs):
            captured_args.append(command)
            out_idx = command.index('-out') + 1
            Path(command[out_idx]).write_bytes(synthetic_pe64(security_rva=0x2000, security_size=256))
            pass_file = Path(command[command.index('-readpass') + 1])
            pfx_file = Path(command[command.index('-pkcs12') + 1])
            self.assertEqual(pass_file.stat().st_mode & 0o777, 0o600)
            self.assertEqual(pfx_file.stat().st_mode & 0o777, 0o600)
            return SimpleNamespace(returncode=0, stdout='Succeeded\n', stderr='')

        env = self.valid_signing_env()
        with patch.dict(os.environ, env, clear=True), \
             patch.object(sign_windows.subprocess, 'run', side_effect=fake_sign):
            sign_windows.sign_file(target)

        self.assertEqual(len(captured_args), 1)
        self.assertNotIn(env['WINDOWS_CERTIFICATE_PASSWORD'], ' '.join(captured_args[0]))
        self.assertEqual(windows_cross.pe_security_directory(target), (0x2000, 256))

    def test_nsis_plugin_staging_verifies_exact_hashes_from_preinstalled_file(self):
        cache_home = self.root / 'cache'
        preinstalled = self.root / 'bad_plugin.dll'
        preinstalled.write_bytes(b'wrong bytes')
        with self.assertRaisesRegex(ValueError, 'hash mismatch'):
            windows_cross.stage_nsis_plugin(download=False, cache_home=cache_home, preinstalled=preinstalled)


if __name__ == '__main__':
    unittest.main()
