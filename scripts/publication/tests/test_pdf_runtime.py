"""Tampered distribution evidence must never retire the legacy Brotli gate."""
import json
import copy
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).parents[1]))
import pdf_runtime as pdf


class PdfRuntimeTests(unittest.TestCase):
    def setUp(self):
        self.source = Path(__file__).parents[3]
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        shutil.copytree(self.source / pdf.DIRECTORY, self.root / pdf.DIRECTORY)
        for name in ('package.json', 'package-lock.json', 'third-party/assets.json',
                     'src-tauri/tauri.conf.json', 'src/lib/noteExportPdf.ts'):
            target = self.root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(self.source / name, target)
        catalog = pdf.load(self.root, pdf.DIRECTORY + '/DEPENDENCIES.json')
        for record in catalog['components']:
            for notice in record['notices']:
                name = notice['source']
                if not name.startswith(('node_modules/', pdf.DIRECTORY + '/')):
                    target = self.root / name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(self.source / name, target)

    def distribution(self):
        names = [pdf.DIRECTORY + '/generated/runtime.mjs', 'node_modules/pdfmake/build/vfs_fonts.js']
        for name in names:
            target = self.root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            if name.startswith('node_modules/'):
                target.write_bytes(b'font data fixture, not a program')
            else:
                shutil.copyfile(self.source / name, target)
        manifest = copy.deepcopy(pdf.load(self.root, pdf.DIRECTORY + '/generated/manifest.json'))
        manifest['font_profile']['vfs_sha256'] = pdf.digest(pdf.read(self.root, names[1]))
        dist = self.root / 'dist'
        dist.mkdir()
        (dist / 'index.html').write_text('<html>application fixture</html>')
        (dist / 'runtime.js').write_bytes(pdf.read(self.root, names[0]))
        proof = {'schema': 1, 'profile': pdf.PROFILE,
            'runtime_manifest_sha256': pdf.digest(pdf.read(self.root, pdf.DIRECTORY + '/generated/manifest.json')),
            'modules': {names[0]: pdf.digest(pdf.read(self.root, names[0])),
                        names[1]: manifest['font_profile']['vfs_sha256']},
            'chunks': {'runtime.js': names[:2]},
            'files': {name: pdf.digest(pdf.read(dist, name)) for name in ('runtime.js', 'index.html')}}
        (dist / 'pdf-runtime-proof.json').write_text(json.dumps(proof))
        return dist, manifest

    def mutate(self, name, change):
        path = self.root / pdf.DIRECTORY / name
        data = json.loads(path.read_text())
        change(data)
        path.write_text(json.dumps(data))

    def test_complete_offline_profile_and_all_original_notices(self):
        manifest = pdf.verify_profile(self.root)
        records = pdf.collect_notices(self.root, self.root / 'licenses')
        self.assertEqual(22, len(records))
        self.assertEqual(22, len(manifest['packages']))
        self.assertIn('buffer', {r['name'] for r in records})
        self.assertIn('events', {r['name'] for r in records})

    def test_missing_production_proof_does_not_retire_review(self):
        with self.assertRaisesRegex(ValueError, 'Missing PDF evidence'):
            pdf.verify_distribution(self.root)

    def test_missing_changed_and_foreign_module_graphs_fail(self):
        path = self.root / pdf.DIRECTORY / 'generated/manifest.json'
        original = path.read_bytes()
        for mutation in [lambda m: m['inputs'].pop(),
                         lambda m: m['inputs'].append({'path': 'node_modules/brotli/dec/decode.js', 'sha256': '0' * 64}),
                         lambda m: m['packages'].pop(),
                         lambda m: m['transformations'].clear()]:
            path.write_bytes(original)
            self.mutate('generated/manifest.json', mutation)
            with self.assertRaises(ValueError):
                pdf.verify_profile(self.root)

    def test_changed_runtime_and_reintroduced_opaque_program_fail(self):
        path = self.root / pdf.DIRECTORY / 'generated/runtime.mjs'
        path.write_bytes(path.read_bytes() + b'\n// copied unreviewed program\n')
        with self.assertRaisesRegex(ValueError, 'Changed PDF generated artifact'):
            pdf.verify_profile(self.root)

    def test_changed_map_and_incomplete_source_contents_fail(self):
        self.mutate('generated/runtime.mjs.map', lambda m: m['sourcesContent'].pop())
        with self.assertRaises(ValueError):
            pdf.verify_profile(self.root)

    def test_changed_license_and_incomplete_inventory_fail(self):
        catalog = pdf.load(self.root, pdf.DIRECTORY + '/DEPENDENCIES.json')
        notice = self.root / pdf.DIRECTORY / 'notices' / (catalog['components'][0]['notices'][0]['sha256'] + '.txt')
        original = notice.read_bytes()
        notice.write_bytes(original + b' changed')
        with self.assertRaisesRegex(ValueError, 'Changed PDF license text'):
            pdf.collect_notices(self.root, None)
        notice.write_bytes(original)
        self.mutate('DEPENDENCIES.json', lambda m: m['components'].pop())
        with self.assertRaises(ValueError):
            pdf.collect_notices(self.root, None)

    def test_symlinked_artifact_or_parent_fails(self):
        path = self.root / pdf.DIRECTORY / 'generated/runtime.mjs'
        path.unlink()
        path.symlink_to(self.source / pdf.DIRECTORY / 'generated/runtime.mjs')
        with self.assertRaisesRegex(ValueError, 'Linked PDF evidence'):
            pdf.verify_profile(self.root)

    def test_production_changes_extras_and_incomplete_graphs_fail(self):
        # Exercise the production inventory independently of installed npm data.
        # Full profile validation is tested separately and always precedes this
        # stage in the public verify_distribution entry point.
        dist, manifest = self.distribution()
        pdf.verify_production_graph(self.root, dist, manifest)
        for suffix in ('.js', '.cjs', '.wasm'):
            extra = dist / ('old-program' + suffix)
            extra.write_bytes(b'unreviewed code')
            with self.assertRaisesRegex(ValueError, 'production code inventory'):
                pdf.verify_production_graph(self.root, dist, manifest)
            extra.unlink()
        proof = dist / 'pdf-runtime-proof.json'
        data = json.loads(proof.read_text())
        data['chunks'] = {}
        proof.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, 'chunk/module inventory'):
            pdf.verify_production_graph(self.root, dist, manifest)

    def test_foreign_fonts_renderer_and_duplicate_fields_fail(self):
        self.mutate('font-profile.json', lambda m: m['fonts'].update({'foreign.ttf': {}}))
        with self.assertRaises(ValueError):
            pdf.verify_profile(self.root)
        with self.assertRaises(ValueError):
            pdf.regular(self.root, '../foreign')

    def test_restored_editor_sources_assets_and_build_commands_fail(self):
        for name in ('src/components/ExcalidrawEditor.tsx', 'public/assets/excalidraw_editor/index.html',
                     'third-party/excalidraw-0.18.1/package.json'):
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('restored program fixture')
            with self.assertRaisesRegex(ValueError, 'Removed editor'):
                pdf.verify_profile(self.root)
            path.unlink()
            # Remove the editor-only parent after the asset/source fixture.
            if 'excalidraw' in path.parent.name:
                path.parent.rmdir()
        file = self.root / 'package.json'
        data = json.loads(file.read_text())
        data['scripts']['build:excalidraw'] = 'restore editor'
        file.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, 'Removed editor build command'):
            pdf.verify_profile(self.root)

    def test_ordinary_excalidraw_filenames_do_not_restore_an_editor(self):
        path = self.root / 'user-documents/drawing.excalidraw'
        path.parent.mkdir()
        path.write_text('{"type":"excalidraw","elements":[]}')
        self.assertTrue(pdf.verify_no_editor(self.root))

    def test_hidden_embedded_html_and_editor_module_graphs_fail(self):
        dist, manifest = self.distribution()
        path = dist / 'renamed-drawing.html'
        path.write_text('<script>old opaque editor</script>')
        proof_path = dist / 'pdf-runtime-proof.json'
        proof = json.loads(proof_path.read_text())
        proof['files'][path.name] = pdf.digest(path.read_bytes())
        proof_path.write_text(json.dumps(proof))
        with self.assertRaisesRegex(ValueError, 'embedded HTML'):
            pdf.verify_production_graph(self.root, dist, manifest)
        path.unlink()
        proof['files'].pop(path.name)
        proof['modules']['node_modules/@excalidraw/excalidraw/dist/index.js'] = '0' * 64
        proof_path.write_text(json.dumps(proof))
        with self.assertRaisesRegex(ValueError, 'forbidden production module'):
            pdf.verify_production_graph(self.root, dist, manifest)


if __name__ == '__main__':
    unittest.main()
