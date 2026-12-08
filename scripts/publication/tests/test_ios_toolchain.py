"""Exercise the wrapper-to-Xcode toolchain handoff without installing Rust."""
from pathlib import Path
import re
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).parents[3]
PROJECTS = ('src-tauri/ios-project.yml.hbs', 'src-tauri/gen/apple/project.yml',
            'src-tauri/gen/apple/openparrotai-tauri.xcodeproj/project.pbxproj')


class IosToolchainTests(unittest.TestCase):
    def test_direct_xcode_build_defaults_match_the_required_compiler(self):
        for filename in PROJECTS:
            defaults = re.findall(r'OPENPARROT_RUST_TOOLCHAIN:-([0-9.]+)', (ROOT / filename).read_text())
            self.assertEqual(['1.90.0'], defaults, filename)

    def test_nested_xcode_handoff_preserves_default_and_operator_override(self):
        for selected in (None, '1.91.0'):
            with self.subTest(selected=selected), tempfile.TemporaryDirectory() as directory:
                home = Path(directory)
                proxies = home / '.cargo/bin'
                proxies.mkdir(parents=True)
                for name in ('rustup', 'cargo', 'rustc'):
                    path = proxies / name
                    path.write_text('#!/bin/bash\nexit 0\n')
                    path.chmod(0o755)
                npm = home / 'npm'
                # Model Xcode's override after Tauri serializes its parent env.
                npm.write_text('#!/bin/bash\nset -eu\n'
                               'printf "%s\\n" "$RUSTUP_TOOLCHAIN"\n'
                               'RUSTUP_TOOLCHAIN="${OPENPARROT_RUST_TOOLCHAIN:-1.90.0}"\n'
                               'printf "%s\\n" "$RUSTUP_TOOLCHAIN"\n')
                npm.chmod(0o755)
                env = {'HOME':str(home), 'PATH':str(home)+':/usr/bin:/bin',
                       'RUSTUP_TOOLCHAIN':'1.88.0'}
                if selected:
                    env['OPENPARROT_RUST_TOOLCHAIN'] = selected
                result = subprocess.run(['/bin/bash', str(ROOT/'scripts/run-tauri-ios.sh'), 'build'],
                                        env=env, capture_output=True, text=True, check=True)
                self.assertEqual([selected or '1.90.0'] * 2, result.stdout.splitlines())

    def test_missing_rustup_proxies_stop_before_npm(self):
        with tempfile.TemporaryDirectory() as directory:
            result = subprocess.run(['/bin/bash', str(ROOT/'scripts/run-tauri-ios.sh'), 'build'],
                                    env={'HOME':directory,'PATH':'/usr/bin:/bin'},
                                    capture_output=True, text=True)
            self.assertEqual(2, result.returncode)
            self.assertIn('proxies are required', result.stderr)
