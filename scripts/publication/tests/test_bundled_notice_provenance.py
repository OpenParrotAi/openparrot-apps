"""Keep exact embedded-file evidence separate from unresolved package reviews."""
import hashlib
import json
from pathlib import Path
import re
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parents[1]))
import notices

ROOT = Path(__file__).parents[3]
VENDOR = ROOT / 'third-party'


class BundledNoticeProvenanceTests(unittest.TestCase):
    def test_historical_assistant_notice_and_font_identities_are_preserved(self):
        directory = VENDOR / 'Assistant-3.000'
        proof = json.loads((directory / 'SOURCE.json').read_text())
        self.assertFalse((ROOT / proof['bundle_path']).exists())
        self.assertEqual(proof['package'], '@excalidraw/excalidraw@0.18.1')
        self.assertEqual(set(proof['fonts']), {'Assistant-Regular.woff2', 'Assistant-Medium.woff2',
                                             'Assistant-SemiBold.woff2', 'Assistant-Bold.woff2'})
        self.assertTrue(all(re.fullmatch('[a-f0-9]{64}', value) for value in proof['fonts'].values()))
        license_text = (directory / 'LICENSE').read_bytes()
        self.assertEqual(hashlib.sha256(license_text).hexdigest(), proof['sha256'])
        self.assertIn(b'Copyright 2020 The Assistant Project Authors', license_text)
        self.assertIn(b'Copyright 2010 The Source Sans Pro Authors', license_text)
        self.assertIn(b'SIL OPEN FONT LICENSE Version 1.1', license_text)

    def test_decoder_headers_and_license_are_pinned_without_claiming_complete_review(self):
        directory = VENDOR / 'brotli-1.3.3'
        proof = json.loads((directory / 'SOURCE.json').read_text())
        self.assertEqual(proof['notice_review'], 'pending')
        for name, key in [('LICENSE-APACHE-2.0', 'sha256'),
                          ('NOTICE-GOOGLE-DECODER', 'notice_sha256')]:
            self.assertEqual(hashlib.sha256((directory / name).read_bytes()).hexdigest(), proof[key])
        notice = (directory / 'NOTICE-GOOGLE-DECODER').read_text()
        self.assertEqual(notice.count('Copyright 2013 Google Inc. All Rights Reserved.'), 6)
        self.assertEqual(len(proof['brotli_sources']), 11)
        self.assertFalse(any(entry['path'].startswith('build/') for entry in proof['brotli_sources']))

    def test_partial_decoder_notice_still_blocks_windows_and_full_collection(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            vendor = root / 'third-party'
            vendor.mkdir()
            shutil.copytree(VENDOR / 'brotli-1.3.3', vendor / 'brotli-1.3.3')
            shutil.copyfile(VENDOR / 'release-reviews.json', vendor / 'release-reviews.json')
            (vendor / 'assets.json').write_text('[]')
            (root / 'package-lock.json').write_text(json.dumps({'packages': {
                'node_modules/brotli': {'version': '1.3.3', 'license': 'MIT'}}}))
            with patch.object(notices.subprocess, 'check_output', return_value=b'{"packages": []}'):
                for platform in (None, 'windows'):
                    with self.subTest(platform=platform), self.assertRaisesRegex(
                            notices.NoticeCollectionError, 'brotli-1.3.3-package-license-notice review'):
                        notices.collect(root, root / 'output', 'apps', platform=platform)

    def test_font_review_is_preserved_without_the_removed_editor(self):
        assets = {entry['name']: entry for entry in json.loads((VENDOR / 'assets.json').read_text())}
        self.assertEqual(assets['Assistant']['notice_review'], 'complete')
        self.assertNotIn('excalidraw', assets)


if __name__ == '__main__':
    unittest.main()
