import fs from 'node:fs';
import path from 'node:path';
import { buildRuntime, DIRECTORY, forbiddenInput, readSource, sha256, stable, PROFILE } from './build.mjs';

// Runs inside the existing Vite build. No alternate compiler or Node polyfills.
export default function pdfRuntimeProof() {
  let root;
  let outDir;
  let modules;
  let chunks;
  return {
    name: 'reviewed-roboto-pdf-runtime', apply: 'build',
    configResolved(config) { root = config.root; outDir = path.resolve(root, config.build.outDir); },
    async buildStart() {
      for (const name of ['src/components/ExcalidrawEditor.tsx', 'public/assets/excalidraw_editor',
        'third-party/excalidraw-0.18.1', 'scripts/test-excalidraw-browser.cjs']) {
        if (fs.lstatSync(path.join(root, name), { throwIfNoEntry: false })) throw new Error('Removed editor restored');
      }
      const package_ = JSON.parse(readSource(root, 'package.json'));
      if (Object.entries(package_.scripts).some(([name, value]) => /excalidraw/i.test(name + value))) throw new Error('Removed editor build command');
      const config = JSON.parse(readSource(root, 'src-tauri/tauri.conf.json'));
      if (config.app.security.csp['frame-src'] !== "'none'") throw new Error('Unexpected frame permission');
      await buildRuntime({ root }); modules = {}; chunks = {};
    },
    transform(_code, id) {
      if (forbiddenInput(id) || /(?:node_modules\/(?:@excalidraw\/|excalidraw\/)|src\/components\/ExcalidrawEditor\.)/.test(id)) throw new Error('Forbidden code in production graph');
    },
    generateBundle(_options, bundle) {
      for (const [name, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'chunk') continue;
        chunks[name] = [];
        for (const id of Object.keys(chunk.modules)) {
          if (forbiddenInput(id)) throw new Error('Legacy PDF module in chunk');
          const physical = id.replaceAll('\0', '').split('?')[0];
          if (!path.isAbsolute(physical) || !fs.existsSync(physical)) continue; // Vite's own virtual helpers.
          const relative = path.relative(root, physical).split(path.sep).join('/');
          const data = readSource(root, relative);
          modules[relative] = sha256(data);
          chunks[name].push(relative);
        }
        chunks[name].sort();
      }
    },
    writeBundle() {
      const files = {};
      function visit(directory) {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
          const file = path.join(directory, entry.name);
          if (entry.isSymbolicLink()) throw new Error('Linked production evidence');
          if (entry.isDirectory()) visit(file);
          else if (/\.(?:[cm]?js|wasm|map|html)$/.test(entry.name)) {
            const name = path.relative(outDir, file).split(path.sep).join('/');
            files[name] = sha256(readSource(outDir, name));
          }
        }
      }
      visit(outDir);
      const proof = { schema: 1, profile: PROFILE,
        runtime_manifest_sha256: sha256(readSource(root, DIRECTORY + '/generated/manifest.json')),
        modules: Object.fromEntries(Object.entries(modules).sort()),
        chunks: Object.fromEntries(Object.entries(chunks).sort()),
        files: Object.fromEntries(Object.entries(files).sort()) };
      fs.writeFileSync(path.join(outDir, 'pdf-runtime-proof.json'), stable(proof));
    },
  };
}
