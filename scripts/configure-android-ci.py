#!/usr/bin/env python3
"""Configure Android compilation for the two-CPU, 4 GiB disposable CI worker."""
import argparse
import json
import os
from pathlib import Path
import stat
import subprocess
import tempfile

PROPERTIES = '''org.gradle.jvmargs=-Xmx1024m -XX:MaxMetaspaceSize=768m -XX:+ExitOnOutOfMemoryError -Dfile.encoding=UTF-8
org.gradle.daemon=false
org.gradle.parallel=false
org.gradle.workers.max=1
kotlin.compiler.execution.strategy=in-process
'''


def configure(temporary_root, environment_file):
    for value in (str(temporary_root),str(environment_file)):
        if any(character in value for character in ('\n','\r','\0')):
            raise ValueError('CI paths must not contain line breaks or NUL')
    root=Path(temporary_root).resolve(strict=True)
    destination=Path(environment_file)
    if not root.is_dir() or not destination.is_absolute():
        raise ValueError('Existing temporary directory and absolute environment file required')
    descriptor=os.open(destination,os.O_WRONLY|os.O_APPEND|os.O_CREAT|os.O_NOFOLLOW,0o600)
    try:
        if not stat.S_ISREG(os.fstat(descriptor).st_mode):
            raise ValueError('CI environment output must be a regular file')
        home=Path(tempfile.mkdtemp(prefix='openparrot-gradle-',dir=root))
        properties=home/'gradle.properties'
        properties.write_text(PROPERTIES)
        properties.chmod(0o600)
        with os.fdopen(descriptor,'a',closefd=False) as stream:
            stream.write('GRADLE_USER_HOME='+str(home)+'\nCARGO_BUILD_JOBS=1\n'
                         'CARGO_PROFILE_DEV_DEBUG=line-tables-only\n')
        return home
    finally:
        os.close(descriptor)


def memory_snapshot(proc=Path('/proc'), cgroup=Path('/sys/fs/cgroup')):
    """Read numeric guest counters only; never inspect process environments/logs."""
    result = {}
    for filename, fields in (('vmstat', {'oom_kill'}),
                             ('meminfo', {'MemTotal', 'MemAvailable'})):
        try:
            for line in (proc / filename).read_text().splitlines():
                parts = line.split()
                key = parts[0].rstrip(':') if parts else ''
                if key in fields and len(parts) >= 2 and parts[1].isdigit():
                    result[key] = int(parts[1])
        except OSError:
            pass
    for name in ('memory.current', 'memory.peak', 'memory.max'):
        try:
            value = (cgroup / name).read_text().strip()
            if value.isdigit() or value == 'max':
                result[name] = int(value) if value.isdigit() else value
        except OSError:
            pass
    return result


def build(proc=Path('/proc'), cgroup=Path('/sys/fs/cgroup'), target='x86_64'):
    if target not in {'x86_64', 'aarch64'}:
        raise ValueError('Unsupported Android CI target')
    home = Path(os.environ.get('GRADLE_USER_HOME', ''))
    if (not home.is_absolute() or os.environ.get('CARGO_BUILD_JOBS') != '1'
            or os.environ.get('CARGO_PROFILE_DEV_DEBUG') != 'line-tables-only'
            or (home / 'gradle.properties').read_text() != PROPERTIES):
        raise ValueError('The bounded Android CI configuration must be applied before building')
    before = memory_snapshot(proc, cgroup)
    print(json.dumps({'android_memory_before': before}), flush=True)
    result = subprocess.run(['npm', 'run', 'tauri', '--', 'android', 'build',
                             '--debug', '--target', target, '--apk', '--ci'])
    after = memory_snapshot(proc, cgroup)
    delta = (after['oom_kill'] - before['oom_kill']
             if 'oom_kill' in before and 'oom_kill' in after else None)
    code = result.returncode if result.returncode >= 0 else 128 - result.returncode
    print(json.dumps({'android_memory_after': after, 'guest_oom_kill_delta': delta,
                      'build_exit_code': code}), flush=True)
    return code


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--build', action='store_true')
    parser.add_argument('--target', choices=('x86_64', 'aarch64'))
    args = parser.parse_args()
    if args.build:
        return build(target=args.target or 'x86_64')
    if args.target:
        parser.error('--target requires --build')
    if not os.environ.get('RUNNER_TEMP') or not os.environ.get('GITHUB_ENV'):
        raise ValueError('RUNNER_TEMP and GITHUB_ENV are required')
    configure(os.environ['RUNNER_TEMP'],os.environ['GITHUB_ENV'])
    print(json.dumps({'gradle_heap_mib':1024,'gradle_metaspace_mib':768,
                      'gradle_workers':1,'kotlin_compiler':'in-process',
                      'cargo_build_jobs':1,'cargo_dev_debug':'line-tables-only'}))
    return 0


if __name__=='__main__':
    raise SystemExit(main())
