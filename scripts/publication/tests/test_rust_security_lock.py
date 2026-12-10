"""Keep patched Rust dependencies and prevent known yanked versions from returning."""
from pathlib import Path
import tomllib
import unittest

ROOT=Path(__file__).parents[3]


class RustSecurityLockTests(unittest.TestCase):
    def test_rust_packages_keep_the_patched_versions(self):
        with (ROOT/'src-tauri/Cargo.lock').open('rb') as stream:
            packages=tomllib.load(stream)['package']
        # RUSTSEC-2026-0338..0342, 0346..0349, 0381, 0382, 0523, 0524 and 0538.
        # RUSTSEC-2026-0386 (tokio) and RUSTSEC-2026-0486 (rustix).
        # RUSTSEC-2026-0592 (url) and RUSTSEC-2026-0594 (cookie).
        # RUSTSEC-2026-0649, 0650, and 0659 (serde_json).
        floors = {
            'clipboard-win': (5, 4, 3),
            'cookie': (0, 18, 3),
            'quinn-proto': (0, 11, 19),
            'quinn-udp': (0, 5, 16),
            'rustix': (1, 1, 6),
            'rustls': (0, 23, 46),
            'rustls-webpki': (0, 103, 16),
            'serde_json': (1, 0, 157),
            'tokio': (1, 53, 3),
            'url': (2, 5, 9),
            'webpki-roots': (1, 0, 10),
        }
        for name,floor in floors.items():
            versions=[p['version'] for p in packages if p['name']==name]
            self.assertTrue(versions,name)
            for version in versions:
                self.assertRegex(version,r'^\d+\.\d+\.\d+$')
                self.assertGreaterEqual(tuple(map(int,version.split('.'))),floor,name)
                if name == 'quinn-udp':
                    self.assertNotIn(version, {'0.6.0', '0.6.1', '0.6.2'}, name)

    def test_lockfile_excludes_reviewed_yanked_versions(self):
        with (ROOT / 'src-tauri/Cargo.lock').open('rb') as stream:
            packages = tomllib.load(stream)['package']
        yanked = {
            ('async-executor', '1.14.0'),
            ('chacha20', '0.10.1'),
            ('clipboard-win', '5.4.1'),
        }
        locked = {(package['name'], package['version']) for package in packages}
        self.assertEqual(locked & yanked, set())
