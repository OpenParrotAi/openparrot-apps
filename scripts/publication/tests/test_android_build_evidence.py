"""Validate actual APK evidence and keep acceptance isolated from release workflows."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).parents[3]
spec = importlib.util.spec_from_file_location('android_evidence', ROOT / 'scripts/record-android-build.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class AndroidEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.bundle = self.root / 'src-tauri/gen/android/app/build/outputs/apk/arm64/debug'
        self.bundle.mkdir(parents=True)
        (self.root / 'package.json').write_text('{"version":"0.9.1"}')
        self.apk = self.bundle / 'app-arm64-debug.apk'
        self.write_apk()

    def write_apk(self, abi='arm64-v8a', manifest=True):
        with zipfile.ZipFile(self.apk, 'w') as z:
            z.writestr('lib/' + abi + '/libapp.so', b'native-fixture')
            if manifest:
                z.writestr('AndroidManifest.xml', b'manifest-fixture')

    def test_records_exact_downloaded_apk_and_no_release_or_device_claim(self):
        proof = module.collect(self.root, 'a' * 40)
        item = proof['artifacts'][0]
        self.assertEqual('aarch64-linux-android', proof['target'])
        self.assertFalse(proof['release_accepted'])
        self.assertFalse(proof['device_tested'])
        self.assertEqual('debug', proof['build_type'])
        self.assertEqual(['arm64-v8a'], item['native_abis'])
        data = (self.root / 'build-evidence' / item['name']).read_bytes()
        self.assertEqual(len(data), item['bytes'])
        self.assertEqual(hashlib.sha256(data).hexdigest(), item['sha256'])
        self.assertEqual(proof, json.loads((self.root / 'build-evidence/build.json').read_text()))
        with self.assertRaises(FileExistsError):
            module.collect(self.root, 'a' * 40)

    def test_wrong_or_mixed_architecture_and_missing_manifest_fail(self):
        for abi, manifest in [('x86_64', True), ('arm64-v8a', False)]:
            self.write_apk(abi, manifest)
            with self.assertRaises(ValueError): module.collect(self.root, 'a' * 40)
        self.write_apk()
        with zipfile.ZipFile(self.apk, 'a') as z: z.writestr('lib/x86_64/libapp.so', b'wrong-abi')
        with self.assertRaises(ValueError): module.collect(self.root, 'a' * 40)
        self.assertFalse((self.root / 'build-evidence').exists())

    def test_missing_ambiguous_empty_and_symlink_outputs_fail(self):
        second = self.bundle / 'second-debug.apk'
        second.write_bytes(self.apk.read_bytes())
        with self.assertRaises(ValueError): module.collect(self.root, 'a' * 40)
        second.unlink()
        self.apk.write_bytes(b'')
        with self.assertRaises(ValueError): module.collect(self.root, 'a' * 40)
        self.apk.unlink()
        with self.assertRaises(ValueError): module.collect(self.root, 'a' * 40)
        self.apk.symlink_to(self.root / 'package.json')
        with self.assertRaises(ValueError): module.collect(self.root, 'a' * 40)

    def test_mutable_revision_is_rejected(self):
        with self.assertRaises(ValueError): module.collect(self.root, 'main')
