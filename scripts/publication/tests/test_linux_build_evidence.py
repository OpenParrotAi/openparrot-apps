"""Execute artifact collection against complete and invalid build outputs."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).parents[3]
spec = importlib.util.spec_from_file_location('linux_evidence', ROOT / 'scripts/record-linux-build.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class LinuxEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.bundle = self.root / 'src-tauri/target/x86_64-unknown-linux-gnu/release/bundle'
        for name in ('appimage', 'deb'):
            (self.bundle / name).mkdir(parents=True)
        (self.root / 'package.json').write_text('{"version":"0.9.1"}')
        self.app = self.bundle / 'appimage/OpenParrot.AppImage'
        self.deb = self.bundle / 'deb/openparrot.deb'
        self.app.write_bytes(b'appimage-fixture')
        self.deb.write_bytes(b'deb-fixture')

    def test_records_both_downloadable_files_and_matching_hashes(self):
        result = module.collect(self.root, 'a' * 40)
        self.assertEqual('a' * 40, result['commit'])
        self.assertFalse(result['release_accepted'])
        self.assertEqual(2, len(result['artifacts']))
        for item in result['artifacts']:
            data = (self.root / 'build-evidence' / item['name']).read_bytes()
            self.assertEqual(len(data), item['bytes'])
            self.assertEqual(hashlib.sha256(data).hexdigest(), item['sha256'])
        self.assertEqual(result, json.loads((self.root / 'build-evidence/build.json').read_text()))
        with self.assertRaises(FileExistsError):
            module.collect(self.root, 'a' * 40)

    def test_missing_artifact_fails_before_writing_evidence(self):
        self.deb.unlink()
        with self.assertRaises(ValueError):
            module.collect(self.root, 'a' * 40)
        self.assertFalse((self.root / 'build-evidence').exists())

    def test_multiple_artifacts_are_not_silently_selected(self):
        (self.deb.parent / 'second.deb').write_bytes(b'extra')
        with self.assertRaises(ValueError):
            module.collect(self.root, 'a' * 40)

    def test_empty_or_symlink_artifacts_are_rejected(self):
        self.app.write_bytes(b'')
        with self.assertRaises(ValueError):
            module.collect(self.root, 'a' * 40)
        self.app.unlink()
        self.app.symlink_to(self.deb)
        with self.assertRaises(ValueError):
            module.collect(self.root, 'a' * 40)

    def test_revision_must_be_exact(self):
        with self.assertRaises(ValueError):
            module.collect(self.root, 'main')
