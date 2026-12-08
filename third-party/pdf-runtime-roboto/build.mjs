import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

export const PROFILE = 'openparrot-roboto-pdf-v1';
export const FONTKIT_SOURCE = /[\\/]fontkit[\\/]src[\\/].*\.js$/;
export const DEFAULT_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const DIRECTORY = 'third-party/pdf-runtime-roboto';
export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const stable = value => JSON.stringify(value, null, 2) + '\n';
export const sourceRecords = values => Object.entries(values).map(([path, sha256]) => ({ path, sha256 }));
export function sourceIndex(values) {
  if (!Array.isArray(values) || values.some(v => !v || typeof v.path !== 'string' || !/^[a-f0-9]{64}$/.test(v.sha256))
      || new Set(values.map(v => v.path)).size !== values.length) throw new Error('Invalid source records');
  return Object.fromEntries(values.map(v => [v.path, v.sha256]));
}
const slash = value => value.split(path.sep).join('/');

export function readSource(root, relative) {
  if (fs.lstatSync(root).isSymbolicLink()) throw new Error('Linked PDF source root');
  if (path.isAbsolute(relative) || relative.includes('\\') || relative.split('/').includes('..')) {
    throw new Error('Unsafe PDF input path');
  }
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error('Linked PDF input');
  }
  if (!fs.statSync(current).isFile()) throw new Error('Missing PDF input file');
  return fs.readFileSync(current);
}

export function forbiddenInput(id) {
  const name = id.replaceAll('\\', '/').replaceAll('\0', '');
  return /(?:^|\/)node_modules\/(?:dfa|brotli)\//.test(name)
    || /(?:^|\/)fontkit\/dist\//.test(name)
    || /(?:^|\/)pdfmake\/build\/pdfmake(?:\.min)?\.js/.test(name)
    || /fontkit\/src\/(?:WOFF2Font|opentype\/shapers\/(?:IndicShaper|UniversalShaper|gen-indic|gen-use))\./.test(name);
}

export function packageForInput(file, lock) {
  const key = Object.keys(lock.packages).filter(value => value && file.startsWith(value + '/'))
    .sort((a, b) => b.length - a.length)[0];
  if (!key) throw new Error('Unclassified PDF package input: ' + file);
  const package_ = lock.packages[key];
  if (!package_.version || !package_.integrity) throw new Error('Unpinned PDF package');
  return { path: key, name: package_.name || key.split('node_modules/').at(-1),
    version: package_.version, integrity: package_.integrity };
}

export function validateFonts(root) {
  const profile = JSON.parse(readSource(root, DIRECTORY + '/font-profile.json'));
  const source = 'node_modules/pdfmake/build/vfs_fonts.js';
  if (sha256(readSource(root, source)) !== profile.vfs_sha256) throw new Error('Changed Roboto VFS source');
  const require = createRequire(path.join(root, 'package.json'));
  const vfs = require(path.join(root, source));
  const fontkit = require('fontkit'); // Build-only metadata inspection, never emitted.
  if (Object.keys(vfs).sort().join('\n') !== Object.keys(profile.fonts).sort().join('\n')) {
    throw new Error('Changed Roboto font inventory');
  }
  for (const [name, expected] of Object.entries(profile.fonts)) {
    const bytes = Buffer.from(vfs[name], 'base64');
    if (sha256(bytes) !== expected.sha256 || bytes.subarray(0, 4).toString('hex') !== '00010000') {
      throw new Error('Changed Roboto font: ' + name);
    }
    const font = fontkit.create(bytes);
    if (font.fullName !== expected.full_name) throw new Error('Changed Roboto font name');
    for (const table of ['GSUB', 'GPOS']) {
      const scripts = (font[table]?.scriptList || []).map(value => value.tag).sort();
      if (stable(scripts) !== stable(expected[table])
          || scripts.some(value => !['DFLT', 'latn', 'grek', 'cyrl'].includes(value))) {
        throw new Error('Changed Roboto shaping profile');
      }
    }
  }
  return profile;
}

export async function compileRuntime(root = DEFAULT_ROOT) {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major !== 24 || minor < 15) throw new Error('PDF build requires Node 24.15 or newer within major 24');
  if (esbuild.version !== '0.28.2') throw new Error('Unexpected PDF compiler version');
  const fontProfile = validateFonts(root);
  const lock = JSON.parse(readSource(root, 'package-lock.json'));
  for (const [name, version] of Object.entries({ pdfmake: '0.3.13', pdfkit: '0.20.2', fontkit: '2.0.4',
    buffer: '6.0.3', events: '3.3.0' })) {
    if (lock.packages['node_modules/' + name]?.version !== version) throw new Error('Changed PDF package version');
  }
  const absolute = relative => path.join(root, relative);
  const transformations = [];
  const result = await esbuild.build({
    absWorkingDir: root, entryPoints: [DIRECTORY + '/entry.mjs'],
    outfile: DIRECTORY + '/generated/runtime.mjs', bundle: true, write: false,
    format: 'esm', platform: 'browser', target: ['chrome109', 'edge109', 'firefox115', 'safari16'],
    sourcemap: 'linked', sourcesContent: true, metafile: true, legalComments: 'inline',
    inject: [absolute(DIRECTORY + '/buffer.mjs')],
    define: { 'process.env.NODE_ENV': '"production"', 'process.versions.node': 'undefined', __dirname: '"/"' },
    tsconfigRaw: { compilerOptions: { experimentalDecorators: true, useDefineForClassFields: false } },
    plugins: [{ name: PROFILE, setup(build) {
      build.onResolve({ filter: /^@pdfmake-source\// }, args => ({
        path: absolute('node_modules/pdfmake/src/' + args.path.slice('@pdfmake-source/'.length) + '.js'),
      }));
      build.onResolve({ filter: /^@fontkit-source\// }, args => ({
        path: absolute('node_modules/fontkit/src/' + args.path.slice('@fontkit-source/'.length) + '.js'),
      }));
      build.onResolve({ filter: /^fontkit$/ }, () => ({ path: absolute(DIRECTORY + '/fontkit.mjs') }));
      build.onResolve({ filter: /^\.\/shapers$/ }, args => args.importer === absolute('node_modules/fontkit/src/opentype/OTLayoutEngine.js')
        ? { path: absolute(DIRECTORY + '/shapers.mjs') } : null);
      build.onResolve({ filter: /^buffer$/ }, () => ({ path: absolute('node_modules/buffer/index.js') }));
      build.onResolve({ filter: /^fs$/ }, args => {
        if (!['node_modules/pdfmake/src/browser-extensions/index.js',
          'node_modules/png-js/lib/png-js.js'].map(absolute).includes(args.importer)) throw new Error('Unexpected Node filesystem import');
        return { path: absolute('node_modules/pdfmake/src/browser-extensions/virtual-fs-cjs.js') };
      });
      build.onResolve({ filter: /^stream$/ }, args => {
        if (args.importer !== absolute('node_modules/sax/lib/sax.js')) throw new Error('Unexpected Node stream import');
        return { path: absolute(DIRECTORY + '/empty-stream.mjs') };
      });
      build.onLoad({ filter: FONTKIT_SOURCE }, args => {
        const relative = slash(path.relative(root, args.path));
        const original = readSource(root, relative);
        let contents = original.toString();
        if (relative === 'node_modules/fontkit/src/CmapProcessor.js') {
          const pins = JSON.parse(readSource(root, DIRECTORY + '/inputs.json'));
          if (sha256(original) !== sourceIndex(pins.sources)[relative]) throw new Error('Changed Fontkit transformation preimage');
          if ((contents.match(/encodingExists/g) || []).length !== 1
              || !contents.includes('import { encodingExists, getEncoding, getEncodingMapping }')) {
            throw new Error('Changed unused Fontkit import');
          }
          contents = contents.replace('encodingExists, ', '');
          transformations.push({ path: relative, operation: 'remove-unused-encodingExists-import',
            before_sha256: sha256(original), after_sha256: sha256(contents) });
        }
        return { contents, loader: 'ts' };
      });
    } }],
  });
  const inputs = {};
  const packages = new Map();
  for (const file of Object.keys(result.metafile.inputs).sort()) {
    if (forbiddenInput(file)) throw new Error('Forbidden PDF runtime input: ' + file);
    const bytes = readSource(root, file);
    inputs[file] = sha256(bytes);
    if (file.startsWith('node_modules/')) {
      const package_ = packageForInput(file, lock);
      const metadata = JSON.parse(readSource(root, package_.path + '/package.json'));
      if (metadata.name !== package_.name || metadata.version !== package_.version) throw new Error('Changed installed PDF package');
      packages.set(package_.path, package_);
    } else if (!file.startsWith(DIRECTORY + '/')) throw new Error('Unclassified PDF source');
  }
  if (Object.values(result.metafile.outputs).some(output => output.imports.some(value => value.external))) {
    throw new Error('Unresolved external PDF runtime import');
  }
  const files = Object.fromEntries(result.outputFiles.map(file => [path.basename(file.path), file.contents]));
  const upstreamMaps = {};
  for (const file of Object.keys(inputs)) {
    if (fs.existsSync(absolute(file + '.map'))) upstreamMaps[file + '.map'] = sha256(readSource(root, file + '.map'));
  }
  const map = JSON.parse(Buffer.from(files['runtime.mjs.map']).toString());
  if (map.sources.length !== map.sourcesContent.length) throw new Error('Incomplete PDF source map');
  const supplementation = JSON.parse(readSource(root, DIRECTORY + '/upstream/sources.json')).xmldoc_source;
  const originalXml = readSource(root, DIRECTORY + '/upstream/' + supplementation.file);
  if (sha256(originalXml) !== supplementation.sha256) throw new Error('Changed original XML source');
  const mappedSources = {};
  for (let i = 0; i < map.sources.length; i++) {
    const name = slash(path.relative(root, path.resolve(root, DIRECTORY, 'generated', map.sources[i])));
    if (name === 'node_modules/xmldoc/xmldoc.ts' && map.sourcesContent[i] === null) map.sourcesContent[i] = originalXml.toString();
    if (name.startsWith('../') || forbiddenInput(name) || typeof map.sourcesContent[i] !== 'string') throw new Error('Invalid PDF mapped source');
    if (mappedSources[name]) throw new Error('Duplicate PDF mapped source');
    mappedSources[name] = sha256(map.sourcesContent[i]);
  }
  files['runtime.mjs.map'] = Buffer.from(JSON.stringify(map));
  files['runtime.d.mts'] = readSource(root, DIRECTORY + '/runtime.d.mts');
  for (const file of ['build.mjs', 'runtime.d.mts', 'font-profile.json', 'upstream/sources.json', 'upstream/' + supplementation.file]) {
    inputs[DIRECTORY + '/' + file] = sha256(readSource(root, DIRECTORY + '/' + file));
  }
  const manifest = { schema: 1, profile: PROFILE, compiler: { esbuild: esbuild.version, node_major: 24 },
    lock_sha256: sha256(readSource(root, 'package-lock.json')), inputs: sourceRecords(inputs),
    packages: [...packages.values()].sort((a, b) => a.path.localeCompare(b.path, 'en')),
    transformations, upstream_maps: sourceRecords(upstreamMaps), mapped_sources: sourceRecords(mappedSources), font_profile: fontProfile,
    outputs: Object.fromEntries(Object.entries(files).sort().map(([name, bytes]) => [name, { sha256: sha256(bytes), bytes: bytes.length }])),
  };
  const catalog = JSON.parse(readSource(root, DIRECTORY + '/DEPENDENCIES.json'));
  if (stable(catalog.packages) !== stable(manifest.packages)) throw new Error('Incomplete PDF license inventory');
  manifest.licenses_sha256 = sha256(readSource(root, DIRECTORY + '/DEPENDENCIES.json'));
  for (const component of catalog.components) {
    for (const notice of component.notices) {
      if (!/^[a-f0-9]{64}$/.test(notice.sha256)
          || sha256(readSource(root, DIRECTORY + '/notices/' + notice.sha256 + '.txt')) !== notice.sha256) throw new Error('Changed PDF license text');
      if (sha256(readSource(root, notice.source)) !== notice.sha256) throw new Error('Changed original PDF license text');
    }
  }
  return { manifest, files };
}

export function verifyPins(root, manifest) {
  const pins = JSON.parse(readSource(root, DIRECTORY + '/inputs.json'));
  const libraryInputs = manifest.inputs.filter(v => v.path.startsWith('node_modules/'));
  const mappedLibraries = manifest.mapped_sources.filter(v => v.path.startsWith('node_modules/'));
  for (const records of [pins.sources, pins.mapped_sources, pins.upstream_maps, manifest.inputs, manifest.mapped_sources, manifest.upstream_maps]) sourceIndex(records);
  if (stable(pins.packages) !== stable(manifest.packages) || stable(pins.sources) !== stable(libraryInputs)
      || stable(pins.mapped_sources) !== stable(mappedLibraries) || stable(pins.upstream_maps) !== stable(manifest.upstream_maps)) {
    throw new Error('PDF upstream inputs differ from reviewed pins');
  }
}

export async function buildRuntime({ root = DEFAULT_ROOT, write = false } = {}) {
  const { manifest, files } = await compileRuntime(root);
  verifyPins(root, manifest);
  manifest.pins_sha256 = sha256(readSource(root, DIRECTORY + '/inputs.json'));
  files['manifest.json'] = Buffer.from(stable(manifest));
  const directory = path.join(root, DIRECTORY, 'generated');
  let parent = root;
  for (const part of (DIRECTORY + '/generated').split('/')) {
    parent = path.join(parent, part);
    if (fs.lstatSync(parent, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Linked PDF output directory');
  }
  for (const name of Object.keys(files)) {
    const info = fs.lstatSync(path.join(directory, name), { throwIfNoEntry: false });
    if (info && (info.isSymbolicLink() || !info.isFile())) throw new Error('Linked or invalid PDF output');
  }
  if (write) fs.mkdirSync(directory, { recursive: true });
  if (fs.existsSync(directory) && fs.readdirSync(directory).some(name => !(name in files))) throw new Error('Unexpected PDF output file');
  for (const [name, bytes] of Object.entries(files)) {
    if (write) {
      const target = path.join(directory, name);
      fs.writeFileSync(target, bytes);
    } else if (!readSource(root, DIRECTORY + '/generated/' + name).equals(Buffer.from(bytes))) {
      throw new Error('Stale or changed generated PDF artifact: ' + name);
    }
  }
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !['--write', '--check'].includes(args[0])) throw new Error('Use --write or --check');
  buildRuntime({ write: args[0] === '--write' }).then(manifest => {
    console.log(stable({ profile: PROFILE, packages: manifest.packages.length, runtime: manifest.outputs['runtime.mjs'] }));
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
