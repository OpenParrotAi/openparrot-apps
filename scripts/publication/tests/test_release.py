import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import os
import hashlib
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('release', Path(__file__).parents[1] / 'release.py')
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


class ReleaseTests(unittest.TestCase):
    def test_app_catalog_contains_only_present_official_downloads(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            metadata={"repository":"OpenParrotAi/openparrot-apps","version":"0.9.0","supportedApiContracts":[1]}
            (root/'release.json').write_text(json.dumps(metadata))
            names=(
                'OpenParrotAI-0.9.0-x86_64-pc-windows-msvc.exe',
                'OpenParrotAI-0.9.0-x86_64-apple-darwin.dmg',
                'OpenParrotAI-0.9.0-aarch64-apple-darwin.dmg',
                'OpenParrotAI-0.9.0-x86_64-unknown-linux-gnu.AppImage',
                'OpenParrotAI-0.9.0-x86_64-unknown-linux-gnu.deb',
                'OpenParrotAI-0.9.0-android-arm64.apk',
            )
            for name in names: (root/name).write_bytes(b'asset')
            with patch.object(release,'request',return_value=None), \
                 patch.dict(os.environ,{'TESTFLIGHT_PUBLIC_LINK':'https://testflight.apple.com/join/abc123'}):
                release.prepare_app_release_catalog(root,root,'/repos/OpenParrotAi/openparrot-apps')
            catalog=json.loads((root/'openparrot-app-release.json').read_text())
            entry=catalog['releases'][0]
            self.assertEqual(entry['supportedApiContracts'],[1])
            self.assertEqual(set(entry['downloads']),{
                'windows-x86_64','macos-x86_64','macos-aarch64','linux-x86_64-appimage',
                'linux-x86_64-deb','android-aarch64','ios'})
            self.assertTrue(all(value.startswith(('https://github.com/OpenParrotAi/openparrot-apps/releases/download/v0.9.0/',
                                                  'https://testflight.apple.com/join/')) for value in entry['downloads'].values()))

    def test_app_catalog_rejects_untrusted_historical_downloads(self):
        valid={"version":"0.8.0","supportedApiContracts":[1],"downloads":{
            "windows-x86_64":"https://github.com/OpenParrotAi/openparrot-apps/releases/download/v0.8.0/app.exe"}}
        untrusted={**valid,"version":"0.7.0","downloads":{"windows-x86_64":"https://example.test/app.exe"}}
        self.assertTrue(release.valid_catalog_entry(valid))
        self.assertFalse(release.valid_catalog_entry(untrusted))

    def test_desktop_catalog_keeps_historical_mobile_downloads(self):
        history = {"version": "0.8.0", "supportedApiContracts": [1], "downloads": {
            "android-aarch64": "https://github.com/OpenParrotAi/openparrot-apps/releases/download/v0.8.0/app.apk",
            "ios": "https://testflight.apple.com/join/abc123"}}
        metadata = {"repository": "OpenParrotAi/openparrot-apps", "version": "0.9.0",
                    "supportedApiContracts": [1], "mobileRelease": False}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "release.json").write_text(json.dumps(metadata))
            downloads = release.product_downloads(metadata["version"], include_mobile=False)
            for name in downloads.values():
                (root / name).touch()
            with patch.dict(os.environ, {"TESTFLIGHT_PUBLIC_LINK": history["downloads"]["ios"]}):
                release.prepare_app_release_catalog(root, root, None, previous=[history])
            current, previous = json.loads((root / "openparrot-app-release.json").read_text())["releases"]
            self.assertEqual(set(current["downloads"]), set(downloads))
            self.assertIsNone(current["iosAvailability"])
            self.assertEqual(previous, history)
        with self.assertRaisesRegex(ValueError, "must be a boolean"):
            release.mobile_release({"mobileRelease": "false"})

    def test_archives_ignore_filesystem_timestamps(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            source=root/'licenses';source.mkdir()
            file=source/'LICENSE';file.write_text('Upstream license')
            release.archive(root/'first.tar.gz',[source])
            os.utime(file,(123456789,123456789))
            release.archive(root/'second.tar.gz',[source])
            self.assertEqual((root/'first.tar.gz').read_bytes(),(root/'second.tar.gz').read_bytes())

    def test_checksums_cover_all_assets_and_are_repeatable(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            (root/'installer.exe').write_bytes(b'installer')
            (root/'sbom.json').write_bytes(b'{}')
            release.checksums(root)
            first=(root/'SHA256SUMS').read_bytes()
            release.checksums(root)
            self.assertEqual(first,(root/'SHA256SUMS').read_bytes())
            self.assertEqual(len(first.splitlines()),2)

    def publish_fixture(self, directory, response):
        env={'GITHUB_REPOSITORY':'OpenParrotAi/openparrot-backend','GITHUB_REF':'refs/tags/v1.0.0'}
        with patch.object(release,'validate',return_value={'repository':env['GITHUB_REPOSITORY'],'version':'1.0.0'}), \
             patch.object(release.subprocess,'check_output',return_value='a'*40), \
             patch.dict(os.environ,env), patch.object(release,'request',side_effect=response) as api:
            release.publish(directory,directory)
            return api.call_args_list

    def test_published_release_never_changes_assets(self):
        with tempfile.TemporaryDirectory() as directory:
            calls=self.publish_fixture(directory,lambda *args,**kwargs:{'id':1,'draft':False})
            self.assertEqual(len(calls),1)
            self.assertEqual(calls[0].args[0],'GET')

    def test_retry_uploads_only_missing_draft_assets(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);(root/'source.tar.gz').write_bytes(b'source')
            def api(method,path,data=None,**kwargs):
                if '/releases/tags/' in path:return {'id':1,'draft':True}
                if method=='GET':return [{'name':'source.tar.gz','digest':'sha256:'+hashlib.sha256(b'source').hexdigest()}]
                return {}
            calls=self.publish_fixture(directory,api)
            uploads=[c for c in calls if c.args[0]=='POST']
            self.assertEqual(len(uploads),1)
            self.assertIn('name=SHA256SUMS',uploads[0].args[1])
            self.assertEqual(calls[-1].args[0],'PATCH')

    def test_changed_draft_asset_blocks_publication(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);(root/'asset').write_bytes(b'changed')
            def api(method,path,data=None,**kwargs):
                if '/releases/tags/' in path:return {'id':1,'draft':True}
                if method=='GET':return [{'name':'asset','digest':'sha256:'+hashlib.sha256(b'original').hexdigest()}]
                if method=='PATCH':self.fail('A changed draft must not be published')
                return {}
            with self.assertRaises(ValueError):self.publish_fixture(directory,api)

    def test_empty_assets_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(ValueError): release.checksums(directory)


if __name__=='__main__': unittest.main()
