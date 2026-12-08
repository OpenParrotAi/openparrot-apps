"""Keep missing license texts distinct from incomplete review inventories."""
import contextlib
import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parents[1]))
import notices


class NoticeTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.vendor = self.root / 'third-party'
        self.vendor.mkdir()
        self.output = self.root / 'output'
        self.write_json(self.root / 'package-lock.json', {'packages': {
            'node_modules/@example/package': {'version': '1.0.0', 'license': 'MIT'}}})
        self.write_json(self.vendor / 'assets.json', [])
        self.write_json(self.vendor / 'release-reviews.json', {})
        metadata = patch.object(notices.subprocess, 'check_output', return_value=b'{"packages": []}')
        metadata.start()
        self.addCleanup(metadata.stop)

    def write_json(self, path, value):
        path.write_text(json.dumps(value))

    def add_license(self):
        package = self.vendor / '@example/package-1.0.0'
        package.mkdir(parents=True)
        (package / 'LICENSE').write_text('Upstream license fixture\n')
        self.write_json(package / 'SOURCE.json', {'url': 'https://example.org/LICENSE'})

    def collect(self):
        notices.collect(self.root, self.output, 'apps')

    def test_missing_package_has_notice_guidance_without_pending_reviews(self):
        with self.assertRaises(notices.NoticeCollectionError) as error:
            self.collect()
        self.assertIn('Missing upstream license files', str(error.exception))
        self.assertIn('@example/package@1.0.0', str(error.exception))
        self.assertNotIn('Pending dependency reviews', str(error.exception))
        self.assertIn('must not be distributed', str(error.exception))

    def test_vendored_scoped_package_copies_notice_hash_and_provenance(self):
        self.add_license()
        self.collect()
        records = json.loads((self.output / 'dependencies.json').read_text())
        self.assertEqual(len(records), 1)
        record = records[0]
        self.assertEqual(record['name'], '@example/package')
        self.assertEqual(record['provenance']['url'], 'https://example.org/LICENSE')
        for filename, checksum in record['notices'].items():
            content = (self.output / filename).read_bytes()
            self.assertEqual(content, b'Upstream license fixture\n')
            self.assertEqual(checksum, hashlib.sha256(content).hexdigest())

    def test_platform_review_still_fails_with_all_package_notices_present(self):
        self.add_license()
        self.write_json(self.vendor / 'release-reviews.json', {'android-runtime': 'pending'})
        with self.assertRaises(notices.NoticeCollectionError) as error:
            self.collect()
        self.assertIn('Pending dependency reviews', str(error.exception))
        self.assertIn('android-runtime review', str(error.exception))
        self.assertNotIn('Missing upstream license files', str(error.exception))

    def test_explicit_android_review_blocks_android_and_full_collection_but_not_windows(self):
        self.add_license()
        self.write_json(self.vendor / 'release-reviews.json', {
            'android-runtime': {'status': 'pending', 'platforms': ['android']}})
        for platform in (None, 'android'):
            with self.subTest(platform=platform), self.assertRaisesRegex(
                    notices.NoticeCollectionError, 'android-runtime review'):
                notices.collect(self.root, self.output, 'apps', platform=platform)
        notices.collect(self.root, self.output, 'apps', platform='windows')
        self.assertTrue((self.output / 'dependencies.json').is_file())

    def test_legacy_review_remains_global_with_platform_selected(self):
        self.add_license()
        self.write_json(self.vendor / 'release-reviews.json', {'shared-runtime': 'pending'})
        with self.assertRaisesRegex(notices.NoticeCollectionError, 'shared-runtime review'):
            notices.collect(self.root, self.output, 'apps', platform='windows')

    def test_desktop_collection_excludes_only_mobile_reviews(self):
        self.add_license()
        inventory = self.vendor / 'release-reviews.json'
        reviews = {'android-runtime': {'status': 'pending', 'platforms': ['android']},
                   'ios-runtime': {'status': 'pending', 'platforms': ['ios']}}
        self.write_json(inventory, reviews)
        notices.collect(self.root, self.output, 'apps', desktop_only=True)
        reviews.update({'shared': 'pending', 'mac-runtime': {'status': 'pending', 'platforms': ['macos', 'ios']}})
        self.write_json(inventory, reviews)
        with self.assertRaises(notices.NoticeCollectionError) as error:
            notices.collect(self.root, self.output, 'apps', desktop_only=True)
        self.assertIn('shared review', str(error.exception))
        self.assertIn('mac-runtime review', str(error.exception))
        self.assertNotIn('android-runtime review', str(error.exception))
        self.assertNotIn('ios-runtime review', str(error.exception))

    def test_platform_selection_does_not_skip_missing_notices_or_bundled_reviews(self):
        self.write_json(self.vendor / 'assets.json', [
            {'name': 'editor', 'version': '1.0', 'license': 'MIT', 'notice_review': 'pending'}])
        with self.assertRaises(notices.NoticeCollectionError) as error:
            notices.collect(self.root, self.output, 'apps', platform='windows')
        self.assertIn('@example/package@1.0.0', str(error.exception))
        self.assertIn('editor@1.0 bundled dependency notice review', str(error.exception))

    def test_invalid_scope_fails_even_for_an_unrelated_platform(self):
        bad_reviews = [
            {'status': 'pending', 'platforms': []},
            {'status': 'pending', 'platforms': 'android'},
            {'status': 'pending', 'platforms': ['andriod']},
            {'status': 'pending', 'platforms': ['android', 'android']},
            {'status': 'pending', 'platforms': [None]},
            {'status': 'ignored', 'platforms': ['android']},
            {'status': 'pending', 'platforms': ['android'], 'skip': True},
        ]
        for review in bad_reviews:
            with self.subTest(review=review):
                self.write_json(self.vendor / 'release-reviews.json', {'runtime': review})
                with self.assertRaises(ValueError):
                    notices.pending_platform_reviews(self.vendor / 'release-reviews.json', 'windows')

    def test_platform_rejected_for_other_ecosystems_and_unknown_names(self):
        for ecosystem, platform in [('backend', 'windows'), ('apps', 'window')]:
            with self.subTest(ecosystem=ecosystem, platform=platform), self.assertRaises(ValueError):
                notices.collect(self.root, self.output, ecosystem, platform=platform)
        self.assertFalse(self.output.exists())

    def test_cli_windows_collection_uses_explicit_scope(self):
        self.add_license()
        self.write_json(self.vendor / 'release-reviews.json', {
            'android-runtime': {'status': 'pending', 'platforms': ['android']}})
        notices.main(['apps', '--root', str(self.root), '--output', str(self.output),
                      '--platform', 'windows'])

    def test_asset_license_does_not_satisfy_transitive_review(self):
        self.add_license()
        asset = self.vendor / 'editor-1.0'
        asset.mkdir()
        (asset / 'LICENSE').write_text('Editor license fixture\n')
        self.write_json(self.vendor / 'assets.json', [
            {'name': 'editor', 'version': '1.0', 'license': 'MIT', 'notice_review': 'pending'}])
        with self.assertRaisesRegex(notices.NoticeCollectionError, 'editor@1.0 bundled dependency notice review'):
            self.collect()
        self.write_json(self.vendor / 'assets.json', [
            {'name': 'editor', 'version': '1.0', 'license': 'MIT', 'notice_review': 'complete'}])
        self.collect()

    def test_cli_reports_both_categories_and_exits_nonzero_without_traceback(self):
        self.write_json(self.vendor / 'release-reviews.json', {'android-runtime': 'pending'})
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr), self.assertRaises(SystemExit) as error:
            notices.main(['apps', '--root', str(self.root), '--output', str(self.output)])
        self.assertEqual(error.exception.code, 1)
        self.assertIn('Missing upstream license files', stderr.getvalue())
        self.assertIn('Pending dependency reviews', stderr.getvalue())
        self.assertNotIn('Traceback', stderr.getvalue())


if __name__ == '__main__':
    unittest.main()
