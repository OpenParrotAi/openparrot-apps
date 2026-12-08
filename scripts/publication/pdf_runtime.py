"""Offline verification of the one reviewed Roboto PDF distribution profile.

Development packages remain security-audited. An unresolved historical Brotli
notice is excluded from a distribution only after this complete proof succeeds.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re

DIRECTORY = 'third-party/pdf-runtime-roboto'
PROFILE = 'openparrot-roboto-pdf-v1'
HISTORICAL_REVIEW = 'brotli-1.3.3-package-license-notice review'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def regular(root, name):
    parts = PurePosixPath(name)
    if (not name or parts.is_absolute() or '..' in parts.parts or '\\' in name
            or str(parts) != name or any(ord(c) < 32 for c in name)):
        raise ValueError('Unsafe PDF evidence path')
    current = Path(root)
    if current.is_symlink():
        raise ValueError('Linked PDF evidence root')
    for part in parts.parts:
        current /= part
        if current.is_symlink():
            raise ValueError('Linked PDF evidence')
    if not current.is_file():
        raise ValueError('Missing PDF evidence: ' + name)
    return current


def read(root, name):
    return regular(root, name).read_bytes()


def load(root, name):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('Duplicate PDF evidence field')
            result[key] = value
        return result
    return json.loads(read(root, name), object_pairs_hook=unique)


def forbidden(name):
    return bool(re.search(r'(^|/)node_modules/(dfa|brotli)/|(^|/)fontkit/dist/'
        r'|(^|/)pdfmake/build/pdfmake(\.min)?\.js'
        r'|fontkit/src/(WOFF2Font|opentype/shapers/(IndicShaper|UniversalShaper|gen-indic|gen-use))\.', name))


def editor_module(name):
    return bool(re.search(r'(^|/)node_modules/(?:@excalidraw/|excalidraw/)'
                         r'|(^|/)src/components/ExcalidrawEditor\.'
                         r'|(^|/)(?:public/)?assets/excalidraw_editor/', name))


def verify_no_editor(root):
    """Fixed removal invariant; filenames and historical prose remain allowed."""
    root = Path(root)
    for name in ('src/components/ExcalidrawEditor.tsx', 'public/assets/excalidraw_editor',
                 'third-party/excalidraw-0.18.1', 'scripts/test-excalidraw-browser.cjs'):
        path = root / name
        if path.exists() or path.is_symlink():
            raise ValueError('Removed editor source or asset restored')
    package = load(root, 'package.json')
    for name, command in package.get('scripts', {}).items():
        if 'excalidraw' in name.casefold() or 'excalidraw' in command.casefold():
            raise ValueError('Removed editor build command restored')
    lock = load(root, 'package-lock.json')
    for name in lock['packages']:
        if editor_module(name + '/'):
            raise ValueError('Removed editor dependency restored')
    for key in ('dependencies', 'devDependencies', 'optionalDependencies'):
        if any(name == 'excalidraw' or name.startswith('@excalidraw/') for name in package.get(key, {})):
            raise ValueError('Removed editor dependency restored')
    assets = load(root, 'third-party/assets.json')
    if any(asset.get('name', '').casefold() == 'excalidraw' for asset in assets):
        raise ValueError('Removed editor asset inventory restored')
    config = load(root, 'src-tauri/tauri.conf.json')
    if config['app']['security']['csp'].get('frame-src') != "'none'":
        raise ValueError('Removed editor frame restriction changed')
    return True


def source_index(records):
    if (not isinstance(records, list) or any(not isinstance(r, dict) or set(r) != {'path', 'sha256'}
            or not isinstance(r['path'], str) or not re.fullmatch('[a-f0-9]{64}', r['sha256']) for r in records)):
        raise ValueError('Invalid PDF source records')
    result = {r['path']: r['sha256'] for r in records}
    if len(result) != len(records):
        raise ValueError('Duplicate PDF source identity')
    return result


def verify_profile(root):
    root = Path(root)
    verify_no_editor(root)
    manifest = load(root, DIRECTORY + '/generated/manifest.json')
    pins = load(root, DIRECTORY + '/inputs.json')
    lock_bytes = read(root, 'package-lock.json')
    lock = json.loads(lock_bytes)['packages']
    if (manifest.get('schema') != 1 or pins.get('schema') != 1
            or manifest.get('profile') != PROFILE
            or manifest.get('compiler') != {'esbuild': '0.28.2', 'node_major': 24}
            or manifest.get('lock_sha256') != digest(lock_bytes)
            or manifest.get('pins_sha256') != digest(read(root, DIRECTORY + '/inputs.json'))):
        raise ValueError('Changed PDF profile identity')
    if manifest.get('packages') != pins.get('packages') or not manifest.get('packages'):
        raise ValueError('Incomplete PDF package inventory')
    for package in manifest['packages']:
        name = package['path']
        current = lock.get(name, {})
        if (forbidden(name + '/') or current.get('version') != package['version']
                or current.get('integrity') != package['integrity']
                or (current.get('name') or name.rsplit('node_modules/', 1)[-1]) != package['name']):
            raise ValueError('Changed PDF package identity')
    inputs = source_index(manifest['inputs'])
    owned = {'buffer.mjs', 'empty-stream.mjs', 'entry.mjs', 'font-profile.json', 'fontkit.mjs',
             'shapers.mjs', 'build.mjs', 'runtime.d.mts', 'upstream/sources.json', 'upstream/xmldoc.ts.txt'}
    if {n for n in inputs if not n.startswith('node_modules/')} != {DIRECTORY + '/' + n for n in owned}:
        raise ValueError('Incomplete PDF build recipe inventory')
    pinned_sources = source_index(pins['sources'])
    if {n: h for n, h in inputs.items() if n.startswith('node_modules/')} != pinned_sources:
        raise ValueError('Incomplete PDF input graph')
    for name, checksum in inputs.items():
        if forbidden(name):
            raise ValueError('Forbidden PDF runtime module')
        if not name.startswith('node_modules/') or (root / name).exists():
            if digest(read(root, name)) != checksum:
                raise ValueError('Changed PDF source input')
    if manifest['upstream_maps'] != pins['upstream_maps']:
        raise ValueError('Changed PDF upstream maps')
    for name, checksum in source_index(manifest['upstream_maps']).items():
        if (root / name).exists() and digest(read(root, name)) != checksum:
            raise ValueError('Changed PDF original source map')
    output = manifest['outputs']
    if set(output) != {'runtime.mjs', 'runtime.mjs.map', 'runtime.d.mts'}:
        raise ValueError('Incomplete PDF output inventory')
    generated = regular(root, DIRECTORY + '/generated/runtime.mjs').parent
    if {p.name for p in generated.iterdir()} != set(output) | {'manifest.json'}:
        raise ValueError('Unexpected PDF generated file')
    for name, expected in output.items():
        data = read(root, DIRECTORY + '/generated/' + name)
        if expected != {'sha256': digest(data), 'bytes': len(data)}:
            raise ValueError('Changed PDF generated artifact')
    mapping = load(root, DIRECTORY + '/generated/runtime.mjs.map')
    if (mapping.get('version') != 3 or len(mapping['sources']) != len(mapping['sourcesContent'])
            or mapping.get('sourceRoot', '') != ''):
        raise ValueError('Incomplete PDF source map')
    mapped = {}
    base = PurePosixPath(DIRECTORY + '/generated')
    for source, content in zip(mapping['sources'], mapping['sourcesContent']):
        # Resolve lexical parent paths, then validate the resulting project path.
        parts = []
        for part in (base / source).parts:
            if part == '..':
                if not parts:
                    raise ValueError('Escaping PDF source map')
                parts.pop()
            elif part != '.':
                parts.append(part)
        name = '/'.join(parts)
        if (forbidden(name) or not isinstance(content, str) or name in mapped
                or not name.startswith(('node_modules/', DIRECTORY + '/'))):
            raise ValueError('Forbidden or incomplete PDF mapped source')
        mapped[name] = digest(content.encode())
    if (mapped != source_index(manifest['mapped_sources']) or not mapped
            or {n: h for n, h in mapped.items() if n.startswith('node_modules/')} != source_index(pins['mapped_sources'])):
        raise ValueError('Changed PDF mapped module contents')
    transformations = manifest.get('transformations')
    target = 'node_modules/fontkit/src/CmapProcessor.js'
    if (len(transformations) != 1 or transformations[0] != {
            'path': target, 'operation': 'remove-unused-encodingExists-import',
            'before_sha256': pinned_sources[target], 'after_sha256': mapped[target]}):
        raise ValueError('Unexpected PDF source transformation')
    renderer = read(root, 'src/lib/noteExportPdf.ts').decode()
    if (renderer.splitlines()[0] != "import pdfMake from '../../third-party/pdf-runtime-roboto/generated/runtime.mjs';"
            or digest(renderer.split('\n', 1)[1].encode()) != pins['reference']['renderer_body_sha256']):
        raise ValueError('Changed PDF renderer or import')
    font_profile = load(root, DIRECTORY + '/font-profile.json')
    if manifest['font_profile'] != font_profile or len(font_profile['fonts']) != 4:
        raise ValueError('Changed PDF font profile')
    # Still present and audited, but never silently classed as runtime code.
    for package in ('pdfmake', 'fontkit', 'dfa', 'brotli'):
        if lock.get('node_modules/' + package, {}).get('dev') is not True:
            raise ValueError('Legacy PDF build input is not development-only')
    return manifest


def collect_notices(root, output):
    manifest = verify_profile(root)
    catalog = load(root, DIRECTORY + '/DEPENDENCIES.json')
    if (catalog.get('schema') != 1 or catalog.get('packages') != manifest['packages']
            or manifest.get('licenses_sha256') != digest(read(root, DIRECTORY + '/DEPENDENCIES.json'))):
        raise ValueError('Incomplete PDF license package inventory')
    records = catalog.get('components')
    if not isinstance(records, list) or {r['path'] for r in records} != {p['path'] for p in manifest['packages']} or len(records) != len(manifest['packages']):
        raise ValueError('Incomplete PDF license component inventory')
    result = []
    for record in records:
        expected = next(p for p in manifest['packages'] if p['path'] == record['path'])
        if (any(record.get(k) != expected[k] for k in ('name', 'version', 'integrity'))
                or not isinstance(record.get('license'), str) or not record['license'].strip() or not record.get('notices')):
            raise ValueError('Missing PDF license or identity')
        hashes = {}
        for notice in record['notices']:
            checksum = notice['sha256']
            if not re.fullmatch('[a-f0-9]{64}', checksum):
                raise ValueError('Invalid PDF notice hash')
            data = read(root, DIRECTORY + '/notices/' + checksum + '.txt')
            if digest(data) != checksum:
                raise ValueError('Changed PDF license text')
            original = notice['source']
            if not original.startswith('node_modules/') or (Path(root) / 'node_modules').exists():
                if digest(read(root, original)) != checksum:
                    raise ValueError('Changed original PDF license text')
            if output is not None:
                destination = Path(output) / 'pdf-runtime' / (checksum + '.txt')
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(data)
            hashes['pdf-runtime/' + checksum + '.txt'] = checksum
        result.append({'name': record['name'], 'version': record['version'], 'license': record['license'],
            'scope': PROFILE, 'notices': hashes, 'provenance': record})
    return result


def verify_distribution(root, dist=None):
    """Require the actual Vite graph and bytes, not merely absence of names."""
    root = Path(root)
    manifest = verify_profile(root)
    collect_notices(root, None)
    dist = Path(dist) if dist is not None else root / 'dist'
    return verify_production_graph(root, dist, manifest)


def verify_production_graph(root, dist, manifest):
    """Check a producer's complete graph against its already verified profile."""
    root, dist = Path(root), Path(dist)
    proof = load(dist, 'pdf-runtime-proof.json')
    if (proof.get('schema') != 1 or proof.get('profile') != PROFILE
            or proof.get('runtime_manifest_sha256') != digest(read(root, DIRECTORY + '/generated/manifest.json'))):
        raise ValueError('Missing or changed PDF production proof')
    modules = proof.get('modules', {})
    runtime = DIRECTORY + '/generated/runtime.mjs'
    if (modules.get(runtime) != manifest['outputs']['runtime.mjs']['sha256']
            or modules.get('node_modules/pdfmake/build/vfs_fonts.js') != manifest['font_profile']['vfs_sha256']):
        raise ValueError('PDF runtime or fonts absent from production graph')
    for name, checksum in modules.items():
        if forbidden(name) or editor_module(name) or digest(read(root, name)) != checksum:
            raise ValueError('Changed or forbidden production module')
    actual = {}
    for file in dist.rglob('*'):
        if file.is_symlink():
            raise ValueError('Linked production file')
        if file.is_file() and file.suffix in ('.js', '.mjs', '.cjs', '.wasm', '.map', '.html'):
            name = file.relative_to(dist).as_posix()
            actual[name] = digest(read(dist, name))
    if not actual or actual != proof.get('files'):
        raise ValueError('Incomplete or changed production code inventory')
    if {name for name in actual if name.endswith('.html')} != {'index.html'}:
        raise ValueError('Unexpected embedded HTML program')
    for name in actual:
        if name.endswith('.map'):
            mapping = load(dist, name)
            if (not isinstance(mapping.get('sources'), list)
                    or len(mapping['sources']) != len(mapping.get('sourcesContent', []))
                    or any(not isinstance(s, str) or forbidden(s) or editor_module(s) for s in mapping['sources'])):
                raise ValueError('Incomplete or forbidden production source map')
    chunks = proof.get('chunks', {})
    if (not chunks or set(chunks) != {name for name in actual if name.endswith(('.js', '.mjs', '.cjs', '.wasm'))}
            or any(not isinstance(values, list) for values in chunks.values())
            or set(modules) != {name for values in chunks.values() for name in values}):
        raise ValueError('Incomplete production chunk/module inventory')
    return proof


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', default='.')
    parser.add_argument('--distribution', action='store_true')
    args = parser.parse_args()
    value = verify_distribution(args.root) if args.distribution else verify_profile(args.root)
    print(json.dumps({'profile': value['profile'], 'verified': True, 'distribution': args.distribution}))
