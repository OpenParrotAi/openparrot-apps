import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { fs, zip } from '@appium/support';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'openparrot-appium-security-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'source');
  mkdirSync(join(source, 'nested'), { recursive: true });
  writeFileSync(join(source, 'app.apk'), 'test package');
  writeFileSync(join(source, 'nested', 'other.apk'), 'nested package');
  writeFileSync(join(source, 'nested', 'ignored.apk'), 'excluded package');
  return { root, source };
}

test('Appium discovers and archives matching files with exclusions', async (t) => {
  const { root, source } = fixture(t);
  const options = { cwd: source, ignore: ['**/ignored.apk'] };
  const expected = ['app.apk', 'nested/other.apk'];
  assert.deepEqual((await fs.glob('**/*.apk', options)).sort(), expected);

  const archive = join(root, 'packages.zip');
  await zip.toArchive(archive, { pattern: '**/*.apk', ...options });
  const entries = [];
  await zip.readEntries(archive, ({ entry }) => entries.push(entry.fileName));
  assert.deepEqual(entries.sort(), expected);
});

test('Appium stops directory traversal when canceled during a read', async (t) => {
  const { source } = fixture(t);
  const controller = new AbortController();
  const reason = new Error('cancel traversal');
  let reads = 0;
  const traversal = fs.glob('**/*.apk', {
    cwd: source,
    signal: controller.signal,
    fs: {
      readdir(path, options, callback) {
        reads += 1;
        // Cancel after the directory is read but before the walker processes it.
        const entries = readdirSync(path, options);
        setImmediate().then(() => {
          controller.abort(reason);
          callback(null, entries);
        });
      },
    },
  });
  await assert.rejects(traversal, (error) => error === reason);
  // Let callbacks queued by the canceled walk run before checking for new reads.
  await setImmediate();
  await setImmediate();
  assert.equal(reads, 1);
});

test('archive pattern preprocessing stays bounded for repeated parent globstars', () => {
  // Run adversarial input in a process with explicit time and memory limits.
  const result = spawnSync(process.execPath, ['--max-old-space-size=64', '-e', `
    const { createRequire } = require('node:module');
    const archiveRequire = createRequire(require.resolve('readdir-glob'));
    const { Minimatch } = archiveRequire('minimatch');
    require('node:assert/strict').throws(() => {
      new Minimatch('**/../a/b/'.repeat(32) + 'target', {
        optimizationLevel: 2,
        braceExpandMax: 64,
      });
    }, RangeError);
  `], { cwd: import.meta.dirname, timeout: 3000, encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});
