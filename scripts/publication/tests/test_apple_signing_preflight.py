from contextlib import contextmanager
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parents[1]))
import check_apple_signing as probe


class SigningPreflightTests(unittest.TestCase):
    def test_credentials_restore_on_failure_and_reject_links_before_environment_change(self):
        with tempfile.TemporaryDirectory() as directory:
            assets = Path(directory)
            for name in ('AppleDeveloperIDApplication.p12', 'AuthKey_ABCDEFGHIJ.p8', 'OpenParrotAIProvisioning.provisionprofile'):
                (assets / name).write_bytes(b'test-only')
            with patch.dict(os.environ, {'APPLE_API_KEY': 'old'}, clear=True):
                with self.assertRaises(RuntimeError):
                    with probe.credentials(assets, 'identity', 'ABCDEFGHIJ', '739e40e2-50c9-4b32-99a2-240eb9d00cd1', 'test-password'):
                        self.assertEqual(os.environ['APPLE_API_KEY'], 'ABCDEFGHIJ')
                        raise RuntimeError('test')
                self.assertEqual(dict(os.environ), {'APPLE_API_KEY': 'old'})
                key = assets / 'AuthKey_ABCDEFGHIJ.p8'
                key.unlink()
                key.symlink_to(assets / 'AppleDeveloperIDApplication.p12')
                with self.assertRaises(ValueError):
                    with probe.credentials(assets, 'identity', 'ABCDEFGHIJ', '739e40e2-50c9-4b32-99a2-240eb9d00cd1', 'test-password'):
                        self.fail('symlink accepted')
                self.assertEqual(dict(os.environ), {'APPLE_API_KEY': 'old'})

    def run_probe(self, details, actual_entitlements):
        exited = []
        @contextmanager
        def signing():
            try:
                yield ({'signingIdentity': 'Developer ID Application: Example (AB12345678)', 'entitlements': '/test-only'},
                       {}, {'sandbox': True}, 'A' * 40, '/temporary/signing.keychain-db')
            finally:
                exited.append(True)
        with patch.object(probe.macos, 'signing', signing), patch.object(probe.macos, 'run') as run, \
                patch.object(probe.macos, 'signed_entitlements', return_value=actual_entitlements), \
                patch.object(probe.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, b'', details)):
            try:
                result = probe.check()
                self.assertFalse(result['product_built'])
                self.assertFalse(result['notarization_submitted'])
                self.assertFalse(result['probe_executed'])
                self.assertEqual([call.args[0] for call in run.call_args_list], ['xcrun', 'codesign', 'codesign'])
                self.assertEqual(run.call_args_list[1].args[1:6],
                                 ('--force', '--sign', 'A' * 40, '--keychain', '/temporary/signing.keychain-db'))
                return result
            finally:
                self.assertEqual(exited, [True])

    def test_signing_requires_verified_identity_timestamp_runtime_and_entitlements(self):
        details = b'Authority=Developer ID Application: Example (AB12345678)\nTimestamp=now\nflags=runtime\n'
        self.assertTrue(self.run_probe(details, {'sandbox': True})['signing_probe_passed'])
        for bad in (details.replace(b'Timestamp=', b'Missing='), details.replace(b'runtime', b'none'), details.replace(b'Example', b'Other')):
            with self.subTest(details=bad), self.assertRaises(ValueError):
                self.run_probe(bad, {'sandbox': True})
        with self.assertRaises(ValueError):
            self.run_probe(details, {'sandbox': False})


if __name__ == '__main__':
    unittest.main()
