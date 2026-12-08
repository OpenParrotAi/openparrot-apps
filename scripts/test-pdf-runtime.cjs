const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const directory = 'third-party/pdf-runtime-roboto';
const builder = import('../third-party/pdf-runtime-roboto/build.mjs');

test('Fontkit source transformation accepts native Windows and POSIX paths only', async () => {
  const { FONTKIT_SOURCE } = await builder;
  for (const prefix of ['/workspace/node_modules/', ['C:', 'workspace', 'node_modules', ''].join('\\')]) {
    const separator = prefix.includes('\\') ? '\\' : '/';
    assert.ok(FONTKIT_SOURCE.test(prefix + ['fontkit', 'src', 'CmapProcessor.js'].join(separator)));
    assert.equal(FONTKIT_SOURCE.test(prefix + ['fontkit', 'dist', 'browser.js'].join(separator)), false);
    assert.equal(FONTKIT_SOURCE.test(prefix + ['fontkit', 'src', 'CmapProcessor.js.map'].join(separator)), false);
    assert.equal(FONTKIT_SOURCE.test(prefix + ['foreign', 'src', 'CmapProcessor.js'].join(separator)), false);
  }
});

test('fresh compilation exactly matches the reviewed graph and artifacts', async () => {
  const { buildRuntime } = await builder;
  const manifest = await buildRuntime();
  assert.equal(manifest.packages.length, 22);
  assert.equal(manifest.transformations.length, 1);
  assert.equal(manifest.transformations[0].operation, 'remove-unused-encodingExists-import');
  const sourceMap = JSON.parse(fs.readFileSync(path.join(root, directory, 'generated/runtime.mjs.map')));
  assert.ok(sourceMap.sources.length > 200);
  assert.ok(sourceMap.sourcesContent.every(value => typeof value === 'string'));
});

test('missing, changed or additional upstream modules cannot reuse the fixed pins', async () => {
  const { verifyPins } = await builder;
  const original = JSON.parse(fs.readFileSync(path.join(root, directory, 'generated/manifest.json')));
  for (const mutation of [
    m => { m.inputs = m.inputs.filter(v => v.path !== 'node_modules/fontkit/src/TTFFont.js'); },
    m => { m.inputs.find(v => v.path === 'node_modules/fontkit/src/TTFFont.js').sha256 = '0'.repeat(64); },
    m => { m.inputs.push({ path: 'node_modules/brotli/dec/decode.js', sha256: '0'.repeat(64) }); },
    m => { m.packages.pop(); },
    m => { m.mapped_sources.find(v => v.path === 'node_modules/fontkit/src/TTFFont.js').sha256 = '0'.repeat(64); },
  ]) {
    const altered = structuredClone(original); mutation(altered);
    assert.throws(() => verifyPins(root, altered), /differ/);
  }
});

test('missing sources and symlinks are rejected before compilation', async () => {
  const { readSource } = await builder;
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-input-test-'));
  try {
    fs.writeFileSync(path.join(temporary, 'original'), 'fixture');
    fs.symlinkSync('original', path.join(temporary, 'linked'));
    for (const name of ['linked', '../escape', '/absolute', 'missing']) assert.throws(() => readSource(temporary, name));
    fs.symlinkSync(temporary, path.join(temporary, 'linked-root'));
    assert.throws(() => readSource(path.join(temporary, 'linked-root'), 'original'), /Linked/);
  } finally { fs.rmSync(temporary, { recursive: true }); }
});

test('only the four original Roboto fonts are accepted and Buffer is lexical', async () => {
  const runtime = (await import('../third-party/pdf-runtime-roboto/generated/runtime.mjs')).default;
  const fonts = require('pdfmake/build/vfs_fonts');
  assert.doesNotThrow(() => runtime.addVirtualFileSystem(fonts));
  for (const bad of [{}, { ...fonts, 'foreign.ttf': fonts['Roboto-Regular.ttf'] },
    { ...fonts, 'Roboto-Regular.ttf': 'AA==' }]) assert.throws(() => runtime.addVirtualFileSystem(bad));
  const before = global.Buffer;
  global.Buffer = undefined;
  try { assert.doesNotThrow(() => runtime.addVirtualFileSystem(fonts)); }
  finally { global.Buffer = before; }
});

test('a broken output symlink fails before any generated file is written', async () => {
  const { buildRuntime, sha256 } = await builder;
  const generated = path.join(root, directory, 'generated');
  const target = path.join(generated, 'runtime.d.mts');
  const original = fs.readFileSync(target);
  const before = Object.fromEntries(fs.readdirSync(generated).map(n => [n, sha256(fs.readFileSync(path.join(generated, n)))]));
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-output-test-'));
  try {
    fs.unlinkSync(target);
    fs.symlinkSync(path.join(temporary, 'must-not-be-created'), target);
    await assert.rejects(buildRuntime({ write: true }), /Linked or invalid/);
    assert.equal(fs.existsSync(path.join(temporary, 'must-not-be-created')), false);
  } finally {
    fs.unlinkSync(target); fs.writeFileSync(target, original);
    fs.rmSync(temporary, { recursive: true });
  }
  const after = Object.fromEntries(fs.readdirSync(generated).map(n => [n, sha256(fs.readFileSync(path.join(generated, n)))]));
  assert.deepEqual(after, before);
});

test('the unchanged renderer destroys oversized output without allocating a large fixture', async () => {
  const source = fs.readFileSync(path.join(root, 'src/lib/noteExportPdf.ts'), 'utf8');
  const transformed = require('esbuild').transformSync(source, { loader: 'ts', format: 'cjs' }).code;
  let destroyed = false;
  const listeners = {};
  const stream = { on(name, fn) { listeners[name] = fn; return this; },
    destroy() { destroyed = true; }, end() { listeners.data({ length: 100 * 1024 * 1024 + 1 }); } };
  const fake = { addVirtualFileSystem() {}, setUrlAccessPolicy() {}, createPdf() { return { getStream: async () => stream }; } };
  const output = { exports: {} };
  new Function('module', 'exports', 'require', transformed)(output, output.exports,
    name => name.endsWith('/generated/runtime.mjs') ? fake : {});
  await assert.rejects(output.exports.renderPdf({ blocks: [], images: new Map(), warnings: [] }), /too large/);
  assert.equal(destroyed, true);
});

test('unknown scripts, WOFF2 and prebuilt legacy bundles cannot enter the profile', async () => {
  const { forbiddenInput } = await builder;
  for (const file of ['node_modules/dfa/index.js', 'node_modules/brotli/dec/decode.js',
    'node_modules/fontkit/dist/browser-module.mjs', 'node_modules/pdfmake/build/pdfmake.js',
    'node_modules/fontkit/src/WOFF2Font.js', 'node_modules/fontkit/src/opentype/shapers/IndicShaper.js',
    'node_modules/fontkit/src/opentype/shapers/UniversalShaper.js']) assert.equal(forbiddenInput(file), true);
  const { build } = require('esbuild');
  const result = await build({ entryPoints: [path.join(root, directory, 'shapers.mjs')], write: false,
    bundle: true, format: 'cjs', plugins: [{ name: 'test-source', setup(b) {
      b.onResolve({ filter: /^@fontkit-source\// }, a => ({ path: path.join(root, 'node_modules/fontkit/src', a.path.slice(16) + '.js') }));
    } }] });
  // Test the actual selector; no product/global evaluation capability is added.
  const module_ = { exports: {} };
  new Function('module', 'exports', result.outputFiles[0].text)(module_, module_.exports);
  assert.throws(() => module_.exports.choose('deva'), /Unsupported/);
  assert.ok(module_.exports.choose('latn'));
});


test('PDF comparison normalizes indirect metadata dates and document IDs only', () => {
  const { normalize } = require('./test-pdf-runtime-browser.cjs');
  const pdf = (date, id, text = 'unchanged') => Buffer.from(`%PDF-1.3
1 0 obj
<< /CreationDate 2 0 R /ModDate 2 0 R >>
endobj
2 0 obj
(D:${date}Z)
endobj
3 0 obj
(${text})
endobj
trailer
<< /Info 1 0 R /ID [<${id}> <${id}>] >>
startxref
123
%%EOF
`, 'latin1');
  assert.equal(normalize(pdf('20261115081110', 'abc')), normalize(pdf('20261115081112', 'def')));
  assert.notEqual(normalize(pdf('20261115081110', 'abc')), normalize(pdf('20261115081110', 'abc', 'changed')));
  assert.notEqual(normalize(pdf('20261115081110', 'abc', 'D:20261115081110Z')),
    normalize(pdf('20261115081110', 'abc', 'D:20261115081112Z')));
  assert.throws(() => normalize(Buffer.from(pdf('20261115081110', 'abc').toString().replace('/CreationDate 2 0 R', '/CreationDate 9 0 R'))), /metadata object/);
});
