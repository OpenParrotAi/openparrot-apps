import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parents[1]))
import desktop
from release import windows_signing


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

    def test_policy_defaults_to_signed_and_rejects_unknown_values(self):
        self.assertEqual(windows_signing({}), 'signed')
        self.assertEqual(windows_signing({'windowsSigning': 'unsigned'}), 'unsigned')
        for value in ('auto', '', None, True, [], {}):
            with self.subTest(value=value), self.assertRaises(ValueError):
                windows_signing({'windowsSigning': value})

    def test_unsigned_prepare_needs_no_certificate_and_disables_inherited_signers(self):
        with patch.dict(os.environ, {}, clear=True):
            desktop.prepare('x86_64-pc-windows-msvc')
        config = json.loads((self.root / 'src-tauri/tauri.release.conf.json').read_text())
        self.assertEqual(config['bundle']['windows'], {'certificateThumbprint': None, 'signCommand': None})

    def test_signed_without_certificate_fails_instead_of_falling_back(self):
        for mode in ('signed', None):
            self.metadata(mode)
            with patch.dict(os.environ, {}, clear=True), self.assertRaisesRegex(ValueError, 'Missing signing'):
                desktop.prepare('x86_64-pc-windows-msvc')
        self.assertFalse((self.root / 'src-tauri/tauri.release.conf.json').exists())

    def installer(self):
        path = self.root / 'src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/test.exe'
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b'synthetic installer')
        return path

    def test_collection_checks_exact_policy_then_reports_hash_and_copies_bytes(self):
        path = self.installer()
        for mode, status in (('unsigned', 'NotSigned'), ('signed', 'Valid')):
            self.metadata(mode)
            output = io.StringIO()
            with patch.object(desktop.subprocess, 'run') as run, patch.object(desktop, 'archive'), contextlib.redirect_stdout(output):
                desktop.collect('x86_64-pc-windows-msvc')
            command = run.call_args.args[0]
            self.assertEqual(command[:3], ['pwsh', '-NoProfile', '-Command'])
            self.assertIn(f'-cne "{status}"', command[3])
            self.assertTrue(run.call_args.kwargs['check'])
            self.assertEqual(run.call_args.kwargs['env']['OPENPARROT_VERIFY_FILE'], str(path.resolve()))
            proof = json.loads(output.getvalue())
            self.assertEqual(proof['windows_signing_verification'], mode)
            self.assertEqual(len(proof['sha256']), 64)
            self.assertEqual((self.root / 'release-assets/OpenParrotAI-0.9.1-x86_64-pc-windows-msvc.exe').read_bytes(), path.read_bytes())

    def test_failed_authenticode_check_stops_collection_and_archive(self):
        self.installer()
        with patch.object(desktop.subprocess, 'run', side_effect=subprocess.CalledProcessError(1, 'pwsh')), \
                patch.object(desktop, 'archive') as archive, self.assertRaises(subprocess.CalledProcessError):
            desktop.collect('x86_64-pc-windows-msvc')
        archive.assert_not_called()
        self.assertEqual(list((self.root / 'release-assets').iterdir()), [])




if __name__ == '__main__':
    unittest.main()
