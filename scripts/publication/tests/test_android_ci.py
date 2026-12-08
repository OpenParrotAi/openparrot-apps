"""Resource-budget and isolated Gradle-state regression checks."""
import importlib.util
import contextlib
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT=Path(__file__).parents[3]
SPEC=importlib.util.spec_from_file_location('android_ci',ROOT/'scripts/configure-android-ci.py')
android_ci=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(android_ci)


class AndroidCiTests(unittest.TestCase):
    def test_fresh_private_gradle_state_keeps_existing_config_and_caps_compiler_concurrency(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            existing=root/'existing-gradle.properties'
            existing.write_text('org.gradle.jvmargs=-Xmx2048m\n')
            env=root/'env'
            env.write_text('UNCHANGED=setting\n')
            home=android_ci.configure(root,env)
            properties=dict(line.split('=',1) for line in (home/'gradle.properties').read_text().splitlines())
            self.assertEqual('org.gradle.jvmargs=-Xmx2048m\n',existing.read_text())
            self.assertEqual('in-process',properties['kotlin.compiler.execution.strategy'])
            self.assertLessEqual(int(properties['org.gradle.workers.max']),1)
            self.assertIn('-Xmx1024m',properties['org.gradle.jvmargs'])
            self.assertIn('-XX:MaxMetaspaceSize=768m',properties['org.gradle.jvmargs'])
            self.assertIn('-XX:+ExitOnOutOfMemoryError',properties['org.gradle.jvmargs'])
            self.assertEqual(0o700,home.stat().st_mode & 0o777)
            self.assertEqual(0o600,(home/'gradle.properties').stat().st_mode & 0o777)
            self.assertTrue(env.read_text().startswith('UNCHANGED=setting\n'))
            self.assertIn('CARGO_BUILD_JOBS=1\n',env.read_text())
            self.assertIn('CARGO_PROFILE_DEV_DEBUG=line-tables-only\n',env.read_text())
            self.assertNotEqual(home,android_ci.configure(root,env))

    def test_environment_symlink_and_newline_injection_are_rejected_without_changing_target(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            target=root/'original'
            target.write_text('unchanged')
            link=root/'env'
            link.symlink_to(target)
            with self.assertRaises(OSError):android_ci.configure(root,link)
            with self.assertRaises(ValueError):android_ci.configure(str(root)+'\nUNSAFE=value',target)
            self.assertEqual('unchanged',target.read_text())


    def test_build_reports_guest_oom_delta_and_preserves_real_child_failure_and_signal(self):
        for action, expected, target in (('exit 7', 7, 'x86_64'), ('kill -TERM $$', 143, 'x86_64'), ('exit 0', 0, 'aarch64')):
            with self.subTest(action=action), tempfile.TemporaryDirectory() as directory:
                root=Path(directory)
                proc=root/'proc'; proc.mkdir()
                (proc/'vmstat').write_text('oom_kill 5\nprivate_value 999\n')
                (proc/'meminfo').write_text('MemTotal: 3407872 kB\nMemAvailable: 1000 kB\n')
                cgroup=root/'cgroup'; cgroup.mkdir()
                (cgroup/'memory.max').write_text('max\n')
                home=android_ci.configure(root,root/'environment')
                npm=root/'npm'
                npm.write_text('#!/bin/sh\nprintf "%s\\n" "$@" > "$TEST_ARGUMENTS"\n'
                               'printf "oom_kill 6\\n" > "$TEST_VMSTAT"\n'+action+'\n')
                npm.chmod(0o700)
                output=io.StringIO()
                with patch.dict(os.environ,{'PATH':str(root)+':/usr/bin:/bin',
                                              'TEST_VMSTAT':str(proc/'vmstat'),
                                              'TEST_ARGUMENTS':str(root/'arguments'),
                                              'GRADLE_USER_HOME':str(home),'CARGO_BUILD_JOBS':'1',
                                              'CARGO_PROFILE_DEV_DEBUG':'line-tables-only'}), contextlib.redirect_stdout(output):
                    self.assertEqual(expected,android_ci.build(proc,cgroup,target=target))
                self.assertEqual(['run','tauri','--','android','build','--debug',
                                  '--target',target,'--apk','--ci'],(root/'arguments').read_text().splitlines())
                reports=[json.loads(line) for line in output.getvalue().splitlines()]
                self.assertEqual(5,reports[0]['android_memory_before']['oom_kill'])
                self.assertNotIn('private_value',reports[0]['android_memory_before'])
                self.assertEqual(1,reports[1]['guest_oom_kill_delta'])
                self.assertEqual(expected,reports[1]['build_exit_code'])

    def test_unavailable_memory_counters_are_explicitly_empty(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            self.assertEqual({},android_ci.memory_snapshot(root,root))

    def test_unbounded_build_is_rejected_before_spawning_a_compiler(self):
        with patch.dict(os.environ,{'CARGO_BUILD_JOBS':'2'}), patch.object(android_ci.subprocess,'run') as run:
            with self.assertRaisesRegex(ValueError,'bounded Android CI'):
                android_ci.build()
            run.assert_not_called()

    def test_unsupported_target_is_rejected_before_spawning(self):
        with patch.object(android_ci.subprocess, 'run') as run:
            with self.assertRaisesRegex(ValueError, 'Unsupported Android'):
                android_ci.build(target='all')
            run.assert_not_called()
