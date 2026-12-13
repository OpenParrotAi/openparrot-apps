from copy import deepcopy
from contextlib import chdir, nullcontext
import base64
from datetime import datetime, timedelta, timezone
from functools import partial
import hashlib
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parents[1]))
import macos
import desktop


class ProfileTests(unittest.TestCase):
    def setUp(self):
        self.identity = "Developer ID Application: Example (AB12345678)"
        self.certificate = b"profile-certificate"
        self.fingerprint = hashlib.sha1(self.certificate).hexdigest()
        self.profile = {"ExpirationDate": datetime.now(timezone.utc) + timedelta(days=1),
            "TeamIdentifier": ["AB12345678"], "Platform": ["OSX"], "ProvisionsAllDevices": True,
            "ApplicationIdentifierPrefix": ["PREFIX1234"], "DeveloperCertificates": [self.certificate],
            "Entitlements": {"com.apple.application-identifier": "PREFIX1234.ai.openparrot.app",
                "com.apple.developer.team-identifier": "AB12345678", "keychain-access-groups": ["PREFIX1234.*"]}}

    def validate(self, profile=None, identity=None):
        return macos.profile_entitlements(profile or self.profile, identity or self.identity, self.fingerprint)

    def test_distinct_app_prefix_and_team_are_preserved_without_wildcard(self):
        result = self.validate()
        self.assertEqual(result["keychain-access-groups"], ["PREFIX1234.ai.openparrot.app"])
        self.assertEqual(result["com.apple.developer.team-identifier"], "AB12345678")
        self.assertTrue(result["com.apple.security.app-sandbox"])
        self.assertNotIn("get-task-allow", result)

    def test_project_and_release_allow_only_the_required_sandbox_file_access(self):
        project = plistlib.loads((Path(__file__).parents[3] / 'src-tauri/Entitlements.plist').read_bytes())
        expected = {"com.apple.security.app-sandbox": True,
                    "com.apple.security.network.client": True,
                    "com.apple.security.files.user-selected.read-write": True}
        for entitlements in (project, self.validate()):
            with self.subTest(entitlements=entitlements):
                self.assertEqual({key: value for key, value in entitlements.items()
                                  if key.startswith('com.apple.security.')}, expected)

    def test_expired_development_other_platform_and_other_certificate_rejected(self):
        for field, value in (("ExpirationDate", datetime(2000, 1, 1)),
                             ("ProvisionsAllDevices", False), ("Platform", ["iOS"]),
                             ("TeamIdentifier", ["OTHERTEAM1"]),
                             ("ProvisionedDevices", ["device"]), ("DeveloperCertificates", [b"other"])):
            with self.subTest(field=field):
                profile = deepcopy(self.profile)
                profile[field] = value
                with self.assertRaises(ValueError):
                    self.validate(profile)

    def test_bad_identity_app_id_keychain_or_debug_entitlement_rejected(self):
        with self.assertRaises(ValueError):
            self.validate(identity="Apple Development: Example (AB12345678)")
        for field, value in (("com.apple.application-identifier", "PREFIX1234.*"),
                             ("keychain-access-groups", ["OTHERTEAM1.*"]),
                             ("get-task-allow", True), ("com.apple.security.get-task-allow", True)):
            with self.subTest(field=field):
                profile = deepcopy(self.profile)
                profile["Entitlements"][field] = value
                with self.assertRaises(ValueError):
                    self.validate(profile)

    def test_missing_secrets_fail_before_keychain_changes(self):
        with patch.dict(os.environ, {}, clear=True), patch.object(macos, "run") as run:
            with self.assertRaisesRegex(ValueError, "Missing"):
                with macos.signing():
                    self.fail("Missing certificate accepted")
            run.assert_not_called()

    def test_profile_decode_failure_names_the_operation(self):
        with patch.object(macos, "run", side_effect=ValueError("Apple signing command failed: security")):
            with self.assertRaisesRegex(ValueError, "decode the Developer ID provisioning profile"):
                macos.read_profile(Path("profile.provisionprofile"), "/temporary/signing.keychain-db")

    def test_signing_decodes_the_profile_in_its_temporary_keychain(self):
        encoded = base64.b64encode(b"test-only").decode()
        environment = {"APPLE_SIGNING_IDENTITY": self.identity, "APPLE_API_KEY": "key",
            "APPLE_API_ISSUER": "issuer", "APPLE_CERTIFICATE_PASSWORD": "test-only",
            "APPLE_CERTIFICATE": encoded, "APPLE_API_PRIVATE_KEY_BASE64": encoded,
            "APPLE_DEVELOPER_ID_PROFILE_BASE64": encoded}

        def command(*args):
            if args[:2] == ("security", "find-identity"):
                return f'{self.fingerprint} "{self.identity}"'.encode()
            if args[:3] == ("security", "cms", "-D"):
                return plistlib.dumps(self.profile)
            return b""

        with patch.dict(os.environ, environment, clear=True), patch.object(macos, "run", side_effect=command) as run:
            with macos.signing() as (config, _, _, _, keychain):
                run.assert_any_call("security", "cms", "-D", "-k", keychain, "-i",
                                    config["files"]["embedded.provisionprofile"])

    def test_signing_check_does_not_require_notarization_credentials(self):
        encoded = base64.b64encode(b"test-only").decode()
        environment = {"APPLE_SIGNING_IDENTITY": self.identity, "APPLE_CERTIFICATE_PASSWORD": "test-only",
                       "APPLE_CERTIFICATE": encoded, "APPLE_DEVELOPER_ID_PROFILE_BASE64": encoded}

        def command(*args):
            if args[:2] == ("security", "find-identity"):
                return f'{self.fingerprint} "{self.identity}"'.encode()
            if args[:3] == ("security", "cms", "-D"):
                return plistlib.dumps(self.profile)
            return b""

        with patch.dict(os.environ, environment, clear=True), patch.object(macos, "run", side_effect=command):
            with macos.signing(notarization=False) as (_, resulting_environment, _, certificate, keychain):
                self.assertEqual(certificate, self.fingerprint)
                self.assertNotIn("APPLE_API_KEY_PATH", resulting_environment)
                self.assertFalse(Path(keychain).with_name("api.p8").exists())

    def test_notarization_rejection_does_not_staple(self):
        environment = {"APPLE_API_KEY_PATH": "/private/key.p8", "APPLE_API_KEY": "key", "APPLE_API_ISSUER": "issuer"}
        with patch.object(macos, "run", return_value=b'{"status":"Invalid","id":"submission"}') as run:
            with self.assertRaisesRegex(ValueError, "submission"):
                macos.notarize_dmg("app.dmg", environment)
            self.assertEqual(run.call_count, 1)

    def test_missing_private_key_restores_keychains_and_removes_private_files(self):
        calls, directories = [], []
        def command(*args, **kwargs):
            calls.append(args)
            if args[1:3] == ("list-keychains", "-d") and "-s" not in args:
                return b'"/Users/runner/Library/Keychains/login.keychain-db"\n'
            if args[1] == "import":
                directory = Path(args[2]).parent
                directories.append(directory)
                self.assertEqual(directory.stat().st_mode & 0o777, 0o700)
                for name in ("certificate.p12", "api.p8", "profile.provisionprofile"):
                    self.assertEqual((directory / name).stat().st_mode & 0o777, 0o600)
            return b""  # No valid identity with private key.
        encoded = base64.b64encode(b"test-only").decode()
        environment = {"APPLE_SIGNING_IDENTITY": self.identity, "APPLE_API_KEY": "key",
            "APPLE_API_ISSUER": "issuer", "APPLE_CERTIFICATE_PASSWORD": "test-only",
            "APPLE_CERTIFICATE": encoded, "APPLE_API_PRIVATE_KEY_BASE64": encoded,
            "APPLE_DEVELOPER_ID_PROFILE_BASE64": encoded}
        with patch.dict(os.environ, environment, clear=True), patch.object(macos, "run", side_effect=command):
            with self.assertRaisesRegex(ValueError, "private key"):
                with macos.signing():
                    self.fail("Missing private key accepted")
        self.assertEqual(calls[-2], ("security", "list-keychains", "-d", "user", "-s",
                                     "/Users/runner/Library/Keychains/login.keychain-db"))
        self.assertEqual(calls[-1][1], "delete-keychain")
        self.assertTrue(directories)
        self.assertFalse(directories[0].exists())


class VerificationTests(unittest.TestCase):
    def setUp(self):
        self.entitlements = {"com.apple.security.app-sandbox": True,
            "com.apple.security.network.client": True,
            "com.apple.security.files.user-selected.read-write": True,
            "com.apple.application-identifier": "PREFIX1234.ai.openparrot.app",
            "com.apple.developer.team-identifier": "AB12345678",
            "keychain-access-groups": ["PREFIX1234.ai.openparrot.app"]}

    def read_entitlements(self, payload, returncode=0, stderr=b''):
        result = subprocess.CompletedProcess([], returncode, stdout=payload, stderr=stderr)
        with patch.object(macos.subprocess, 'run', return_value=result):
            return macos.signed_entitlements('App.app')

    def test_accepts_valid_xml_and_binary_entitlements(self):
        for fmt in (plistlib.FMT_XML, plistlib.FMT_BINARY):
            with self.subTest(fmt=fmt):
                self.assertEqual(self.read_entitlements(plistlib.dumps(self.entitlements, fmt=fmt)),
                                 self.entitlements)

    def test_rejects_missing_malformed_and_non_dictionary_entitlements(self):
        for payload in (b'', b'not a plist', b'<?xml version="1.0"?><plist><dict>',
                        plistlib.dumps([]), plistlib.dumps('invalid'), plistlib.dumps({})):
            with self.subTest(payload=payload), self.assertRaisesRegex(ValueError, 'entitlements'):
                self.read_entitlements(payload)

    def test_rejects_invalid_blob_even_when_codesign_exits_successfully(self):
        with self.assertRaisesRegex(ValueError, 'Invalid signed entitlements'):
            self.read_entitlements(plistlib.dumps(self.entitlements),
                stderr=b'warning: binary contains an invalid entitlements blob. The OS will ignore these entitlements.')
        with self.assertRaisesRegex(ValueError, 'Invalid signed entitlements'):
            self.read_entitlements(plistlib.dumps(self.entitlements), returncode=1)

    def test_required_permissions_must_be_present_and_boolean_true(self):
        for key in ('com.apple.security.app-sandbox', 'com.apple.security.network.client',
                    'com.apple.security.files.user-selected.read-write'):
            for value in (None, False, 1, 'true'):
                with self.subTest(key=key, value=value):
                    actual = dict(self.entitlements)
                    if value is None:
                        del actual[key]
                    else:
                        actual[key] = value
                    with self.assertRaisesRegex(ValueError, 'Invalid release entitlements'):
                        self.read_entitlements(plistlib.dumps(actual))

    def test_rejects_unresolved_variables_and_debug_permissions(self):
        for key, value in (('keychain-access-groups', ['$(AppIdentifierPrefix)ai.openparrot.app']),
                           ('get-task-allow', True), ('com.apple.security.get-task-allow', True)):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, 'Invalid release entitlements'):
                self.read_entitlements(plistlib.dumps(dict(self.entitlements, **{key: value})))

    def verify_bundle(self, actual, expected=None, signature_valid=True):
        with tempfile.TemporaryDirectory() as directory:
            app = Path(directory) / 'App.app'
            keychain = str(Path(directory) / 'signing.keychain-db')
            (app / 'Contents').mkdir(parents=True)
            (app / 'Contents/Info.plist').write_bytes(plistlib.dumps({
                'CFBundleIdentifier': 'ai.openparrot.app', 'CFBundleExecutable': 'App'}))
            def command(*args):
                if args[0] == 'lipo':
                    return b'arm64'
                if args[:2] == ('codesign', '--verify') and not signature_valid:
                    raise ValueError('Apple signing command failed: codesign')
                if args[:3] == ('security', 'cms', '-D'):
                    return plistlib.dumps({})
                return b''
            def process(args, **kwargs):
                if args[:2] == ['codesign', '-dv']:
                    return subprocess.CompletedProcess(args, 0, stderr=(
                        b'Authority=Developer ID Application: Example (AB12345678)\n'
                        b'flags=0x10000(runtime)\nTimestamp=Nov 5, 2026\n'))
                if args[:3] == ['codesign', '-d', '--entitlements']:
                    return subprocess.CompletedProcess(args, 0, stdout=plistlib.dumps(actual), stderr=b'')
                if args[0] == 'spctl':
                    return subprocess.CompletedProcess(args, 0, stderr=b'source=Notarized Developer ID')
                self.fail('Unexpected command: ' + args[0])
            with patch.object(macos, 'run', side_effect=command) as run, \
                    patch.object(macos.subprocess, 'run', side_effect=process) as process_run:
                try:
                    macos.verify(app, 'aarch64-apple-darwin', expected_entitlements=expected, keychain=keychain)
                except ValueError:
                    self.assertFalse(any(call.args[0] == 'xcrun' for call in run.call_args_list))
                    self.assertFalse(any(call.args[0][0] == 'spctl' for call in process_run.call_args_list))
                    raise
                run.assert_any_call('security', 'cms', '-D', '-k', keychain, '-i',
                                    str(app / 'Contents/embedded.provisionprofile'))
                run.assert_any_call('xcrun', 'stapler', 'validate', str(app))

    def test_verifies_valid_bundle_through_notarization_and_gatekeeper(self):
        self.verify_bundle(self.entitlements, expected=self.entitlements)

    def test_rejects_extra_or_different_signed_entitlements_before_notarization(self):
        for key, value in (('com.apple.security.files.downloads.read-write', True),
                           ('keychain-access-groups', ['OTHER.ai.openparrot.app'])):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, 'Signed entitlements differ'):
                self.verify_bundle(dict(self.entitlements, **{key: value}), expected=self.entitlements)

    def test_requires_file_selection_permission_even_without_expected_entitlements(self):
        actual = dict(self.entitlements)
        del actual['com.apple.security.files.user-selected.read-write']
        with self.assertRaisesRegex(ValueError, 'Invalid release entitlements'):
            self.verify_bundle(actual)

    def test_rejects_invalid_signature_before_notarization(self):
        with self.assertRaisesRegex(ValueError, 'Apple signing command failed: codesign'):
            self.verify_bundle(self.entitlements, expected=self.entitlements, signature_valid=False)


class BuildTests(unittest.TestCase):
    def test_tauri_wrapper_signs_only_with_the_verified_identity_and_keychain(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            keychain = str(path / "build's keychain-db")
            certificate = "a" * 40
            signer = path / "system codesign"
            signer.write_text("#!/bin/sh\nprintf '%s\\n' \"$@\"\n")
            signer.chmod(0o700)
            with patch.object(macos, "CODESIGN", str(signer)):
                environment = macos.tauri_signing_environment({}, keychain, certificate)
            invoke = partial(subprocess.run, env=environment, capture_output=True, text=True)
            sign = invoke(["codesign", "--force", "-s", certificate, "--options", "runtime", "/tmp/My App"])
            self.assertEqual(sign.returncode, 0)
            self.assertEqual(sign.stdout.splitlines(), [
                "--force", "-s", certificate, "--keychain", keychain, "--options", "runtime", "/tmp/My App",
            ])
            for arguments in (
                ["--force", "-s", "Another identity", "/tmp/My App"],
                ["--force", "-s", certificate, "--keychain", "/tmp/other", "/tmp/My App"],
                ["--sign=" + certificate, "/tmp/My App"],
            ):
                with self.subTest(arguments=arguments):
                    refusal = invoke(["codesign", *arguments])
                    self.assertEqual(refusal.returncode, 2)
                    self.assertEqual(refusal.stdout, "")
            display = invoke(["codesign", "--display", "/tmp/My App"], check=True)
            self.assertEqual(display.stdout.splitlines(), ["--display", "/tmp/My App"])

    def test_signing_probe_removes_the_executable_on_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            keychain = str(Path(directory) / "signing.keychain-db")
            certificate = "a" * 40
            probe = Path(directory) / "codesign-probe"
            def command(*args, **kwargs):
                if args[:2] == ("xcrun", "clang"):
                    self.assertIn(b"int main(void)", kwargs["input"])
                    probe.write_bytes(b"fixture")
                else:
                    raise ValueError("no identity found")

            with patch.object(macos, "run", side_effect=command) as run:
                with self.assertRaisesRegex(ValueError, "signing probe failed.*no identity found"):
                    macos.probe_signing_identity(keychain, certificate)
            run.assert_any_call(
                "xcrun", "clang", "-arch", "arm64", "-x", "c", "-", "-o", str(probe),
                input=b"int main(void) { return 0; }\n",
            )
            run.assert_any_call(
                macos.CODESIGN, "--force", "--sign", certificate, "--keychain", keychain,
                "--timestamp=none", str(probe),
            )
            self.assertFalse(probe.exists())

    def test_codesign_failure_reports_only_known_diagnostics(self):
        for stderr, detail in (
            (b"/private/keychain: no identity found", "no identity found"),
            (b"secret output: errSecInternalComponent; unable to build chain to self-signed root",
             "unable to build chain to self-signed root"),
            (b"private path and unknown output", "unclassified signing error"),
        ):
            with self.subTest(detail=detail):
                result = subprocess.CompletedProcess([macos.CODESIGN], 1, stdout=b"", stderr=stderr)
                with patch.object(macos.subprocess, "run", return_value=result):
                    with self.assertRaises(ValueError) as error:
                        macos.run(macos.CODESIGN, "private argument")
                self.assertEqual(str(error.exception), f"Apple codesign failed (exit 1): {detail}")

    def exercise_build(self, target, app_count=1, dmg_count=1, verification_error=None):
        with tempfile.TemporaryDirectory() as directory, chdir(directory):
            Path('src-tauri').mkdir()
            config_path = Path('src-tauri/tauri.release.conf.json')
            root = Path('src-tauri/target') / target / 'release/bundle'
            events = []
            environment = {'APPLE_API_KEY_PATH': '/temporary/api.p8'}
            certificate = "a" * 40
            keychain = str(Path(directory) / "signing.keychain-db")
            signing_secrets = {'APPLE_CERTIFICATE': 'test-certificate', 'APPLE_CERTIFICATE_PASSWORD': 'test-password'}
            entitlements = {'com.apple.security.app-sandbox': True}

            def probe(actual_keychain, actual_certificate):
                self.assertEqual((actual_keychain, actual_certificate), (keychain, certificate))
                events.append("probe")

            def tauri(command, *, env, check):
                self.assertTrue(config_path.is_file())
                self.assertTrue((Path(env["PATH"].split(os.pathsep)[0]) / "codesign").is_file())
                self.assertEqual(command[command.index('--target') + 1], target)
                self.assertTrue(check)
                self.assertEqual(env["APPLE_SIGNING_IDENTITY"], certificate)
                self.assertEqual(env["APPLE_API_KEY_PATH"], environment["APPLE_API_KEY_PATH"])
                self.assertFalse(signing_secrets.keys() & env.keys())
                bundles = command[command.index('--bundles') + 1].split(',')
                # Model Tauri's cleanup: DMG-only builds do not retain an app.
                if 'app' in bundles:
                    for index in range(app_count):
                        (root / 'macos' / f'App{index}.app').mkdir(parents=True)
                if 'dmg' in bundles:
                    (root / 'dmg').mkdir(parents=True)
                    for index in range(dmg_count):
                        (root / 'dmg' / f'App{index}.dmg').touch()
                events.append('build')

            def verify(app, actual_target, actual_entitlements, actual_certificate, **kwargs):
                self.assertTrue(app.is_dir())
                self.assertEqual((actual_target, actual_entitlements, actual_certificate),
                                 (target, entitlements, certificate))
                self.assertEqual(kwargs, {'keychain': keychain})
                events.append('verify')
                if verification_error:
                    raise ValueError(verification_error)

            def notarize(dmg, actual_environment):
                self.assertTrue(dmg.is_file())
                self.assertEqual(actual_environment, environment)
                events.append('notarize')

            def collect(actual_target):
                self.assertEqual(actual_target, target)
                events.append('collect')

            with patch.dict(os.environ, signing_secrets), \
                    patch.object(macos, 'signing', return_value=nullcontext(
                    ({"signingIdentity": certificate}, environment, entitlements, certificate, keychain))), \
                    patch.object(macos, 'probe_signing_identity', side_effect=probe), \
                    patch.object(macos.subprocess, 'run', side_effect=tauri), \
                    patch.object(macos, 'verify', side_effect=verify), \
                    patch.object(macos, 'notarize_dmg', side_effect=notarize), \
                    patch.object(desktop, 'collect', side_effect=collect):
                if app_count != 1 or dmg_count != 1:
                    with self.assertRaisesRegex(ValueError, 'Expected exactly one app and DMG'):
                        macos.build(target)
                    self.assertEqual(events, ['probe', 'build'])
                elif verification_error:
                    with self.assertRaisesRegex(ValueError, verification_error):
                        macos.build(target)
                    self.assertEqual(events, ['probe', 'build', 'verify'])
                else:
                    macos.build(target)
                    self.assertEqual(events, ['probe', 'build', 'verify', 'notarize', 'collect'])
            self.assertFalse(config_path.exists())

    def test_both_architectures_retain_app_for_verification_before_collection(self):
        for target in ('aarch64-apple-darwin', 'x86_64-apple-darwin'):
            with self.subTest(target=target):
                self.exercise_build(target)

    def test_missing_or_ambiguous_bundles_stop_before_verification(self):
        for apps, dmgs in ((0, 1), (1, 0), (2, 1), (1, 2)):
            with self.subTest(apps=apps, dmgs=dmgs):
                self.exercise_build('x86_64-apple-darwin', apps, dmgs)

    def test_failed_app_verification_prevents_notarization_and_collection(self):
        self.exercise_build('x86_64-apple-darwin', verification_error='Signature rejected')


if __name__ == "__main__":
    unittest.main()
