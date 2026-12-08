// Real-browser differential acceptance; the original library stays in build inputs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const esbuild = require('esbuild');

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function normalize(bytes) {
  const source = bytes.toString('latin1');
  // PDFKit stores dates as indirect strings. Only follow the actual trailer's
  // Info dictionary; dates in document text or unrelated objects stay intact.
  const trailer = /\ntrailer\n<<([\s\S]*?)>>\nstartxref\n\d+\n%%EOF\s*$/.exec(source);
  assert.ok(trailer, 'Expected the fixed PDFKit trailer');
  const info = /\/Info (\d+) (\d+) R\b/.exec(trailer[1]);
  assert.ok(info, 'Missing PDF metadata reference');
  const edits = [];
  function object(number, generation) {
    const pattern = new RegExp('^' + number + ' ' + generation + ' obj\\n([\\s\\S]*?)\\nendobj$', 'gm');
    const matches = [...source.matchAll(pattern)];
    assert.equal(matches.length, 1, 'Missing or ambiguous metadata object');
    return matches[0];
  }
  const metadata = object(info[1], info[2]);
  assert.match(metadata[1], /^<<[\s\S]*>>$/);
  const date = /\/(CreationDate|ModDate)\s+(?:(\d+) (\d+) R|(\(D:\d{14}[^)]*\)))/g;
  for (const field of metadata[1].matchAll(date)) {
    if (field[2]) {
      const value = object(field[2], field[3]);
      assert.match(value[1], /^\(D:\d{14}[^)]*\)$/);
      const offset = value.index + value[0].indexOf('\n') + 1;
      if (!edits.some(edit => edit.start === offset))
        edits.push({ start: offset, end: offset + value[1].length, value: '(D:NORMALIZED)' });
    } else {
      const offset = metadata.index + metadata[0].indexOf('\n') + 1 + field.index;
      edits.push({ start: offset, end: offset + field[0].length, value: '/' + field[1] + '(D:NORMALIZED)' });
    }
  }
  assert.ok(edits.length, 'Missing PDF creation/modification date');
  const ids = /\/ID\s*\[\s*<[a-f0-9]+>\s*<[a-f0-9]+>\s*\]/i.exec(trailer[0]);
  assert.ok(ids, 'Missing PDF document IDs');
  edits.push({ start: trailer.index + ids.index, end: trailer.index + ids.index + ids[0].length, value: '/ID[NORMALIZED]' });
  let result = source;
  for (const edit of edits.sort((a, b) => b.start - a.start))
    result = result.slice(0, edit.start) + edit.value + result.slice(edit.end);
  return result;
}

async function run() {
  const { chromium } = require(process.env.OPENPARROT_PLAYWRIGHT_MODULE || 'playwright-core');
  const root = path.resolve(__dirname, '..');
  const directory = path.join(root, 'third-party/pdf-runtime-roboto');
  const pins = JSON.parse(fs.readFileSync(path.join(directory, 'inputs.json')));
  const reference = fs.readFileSync(path.join(root, 'node_modules/pdfmake/build/pdfmake.js'));
  assert.equal(sha(reference), pins.reference.bundle_sha256);
  const fonts = fs.readFileSync(path.join(root, 'node_modules/pdfmake/build/vfs_fonts.js'), 'utf8');
  const source = fs.readFileSync(path.join(root, 'src/lib/noteExportPdf.ts'), 'utf8');
  assert.equal(sha(source.slice(source.indexOf('\n') + 1)), pins.reference.renderer_body_sha256);
  const renderer = esbuild.transformSync(source, { loader: 'ts', format: 'cjs' }).code;
  const server = http.createServer((req, res) => {
    if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><html><body></body></html>'); }
    else if (['/runtime.mjs', '/runtime.mjs.map'].includes(req.url)) {
      res.setHeader('Content-Type', req.url.endsWith('.map') ? 'application/json' : 'text/javascript');
      res.end(fs.readFileSync(path.join(directory, 'generated', req.url.slice(1))));
    } else res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  const results = [];
  try {
    browser = await chromium.launch({ headless: true,
      ...(process.env.OPENPARROT_CHROMIUM_PATH ? { executablePath: process.env.OPENPARROT_CHROMIUM_PATH } : {}) });
    for (const mode of ['reference', 'candidate']) {
      const page = await browser.newPage();
      const errors = [];
      const unexpected = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', route => {
        if (route.request().url().startsWith(origin + '/')) return route.continue();
        unexpected.push(route.request().url());
        return route.abort();
      });
      await page.goto(origin);
      if (mode === 'reference') {
        await page.addScriptTag({ content: reference.toString() });
        await page.evaluate(() => { globalThis.targetRuntime = pdfMake; });
      } else await page.evaluate(async () => { globalThis.targetRuntime = (await import('/runtime.mjs')).default; });
      await page.addScriptTag({ content: fonts });
      if (mode === 'candidate') await page.evaluate(async () => {
        if (typeof globalThis.Buffer !== 'undefined') throw new Error('Global Buffer must not be installed');
        for (const document of [
          { content: 'foreign font', defaultStyle: { font: 'Foreign' } },
          { content: [{ image: 'remote' }], images: { remote: 'https://example.invalid/image.png' } },
        ]) {
          let rejected = false;
          try { const stream = await targetRuntime.createPdf(document).getStream(); stream.end(); }
          catch { rejected = true; }
          if (!rejected) throw new Error('Untrusted PDF input accepted');
        }
      });
      await page.evaluate(() => {
        globalThis.module = { exports: {} };
        globalThis.exports = module.exports;
        globalThis.require = name => {
          if (name.endsWith('/generated/runtime.mjs')) return targetRuntime;
          if (name === 'pdfmake/build/vfs_fonts') return vfs;
          throw new Error('Unexpected renderer import: ' + name);
        };
      });
      await page.addScriptTag({ content: renderer });
      const generated = await page.evaluate(async () => {
        const text = (value, style = {}) => ({ kind: 'text', text: value, ...style });
        const paragraph = value => ({ kind: 'paragraph', content: [text(value)] });
        const canvas = document.createElement('canvas'); canvas.width = 4; canvas.height = 4;
        const ctx = canvas.getContext('2d'); ctx.fillStyle = 'red'; ctx.fillRect(0, 0, 4, 4);
        const images = new Map([
          ['pixel.png', { type: 'png', dataUrl: canvas.toDataURL('image/png'), width: 4, height: 4 }],
          ['pixel.jpg', { type: 'jpg', dataUrl: canvas.toDataURL('image/jpeg'), width: 4, height: 4 }],
        ]);
        const blocks = [
          ...Array.from({ length: 6 }, (_, i) => ({ kind: 'heading', level: i + 1, content: [text('Heading ' + (i + 1))] })),
          { kind: 'paragraph', content: [text('Übersicht ffi fi fl, Ελληνικά, Кириллица; a\u0308 e\u0301. '),
            text('bold ', { bold: true }), text('italic ', { italic: true }), text('both ', { bold: true, italic: true }),
            text('strike ', { strike: true }), text('code ', { code: true }), text('link', { link: 'https://example.com' })] },
          { kind: 'code', text: 'const value = 42;' }, { kind: 'quote', children: [paragraph('Quoted text')] }, { kind: 'rule' },
          { kind: 'table', rows: [[[text('Name')], [text('Value')]], [[text('Größe')], [text('42')]]] },
          { kind: 'list', ordered: true, start: 3, items: [{ children: [paragraph('First')] }, { children: [paragraph('Second')] }] },
          { kind: 'list', ordered: false, start: 1, items: [{ checked: true, children: [paragraph('Done')] }, { checked: false, children: [paragraph('Open')] }] },
          { kind: 'paragraph', content: [{ kind: 'image', src: 'pixel.png', alt: 'PNG' }, { kind: 'image', src: 'pixel.jpg', alt: 'JPEG' },
            { kind: 'image', src: 'missing', alt: 'Missing image' }] },
          ...Array.from({ length: 80 }, (_, i) => paragraph('Zusätzlicher Absatz ' + i + ' — Ελληνικά Кириллица.')),
        ];
        const data = [];
        for (const [name, doc] of [
          ['all-blocks', { blocks, images, warnings: [] }],
          ['missing-glyphs', { blocks: [paragraph('Unsupported glyph probes: हिन्दी বাংলা ไทย العربية')], images: new Map(), warnings: [] }],
        ]) {
          const bytes = await module.exports.renderPdf(doc);
          data.push({ name, base64: btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')) });
        }
        let invalidImageRejected = false;
        try { await module.exports.renderPdf({ blocks: [{ kind: 'paragraph', content: [{ kind: 'image', src: 'broken', alt: '' }] }],
          images: new Map([['broken', { type: 'png', dataUrl: 'data:image/png;base64,AA==', width: 1, height: 1 }]]), warnings: [] }); }
        catch { invalidImageRejected = true; }
        return { data, invalidImageRejected };
      });
      const files = generated.data.map(({ name, base64 }) => {
        const bytes = Buffer.from(base64, 'base64');
        assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
        if (process.env.OPENPARROT_PDF_EVIDENCE_DIR) {
          fs.mkdirSync(process.env.OPENPARROT_PDF_EVIDENCE_DIR, { recursive: true });
          fs.writeFileSync(path.join(process.env.OPENPARROT_PDF_EVIDENCE_DIR, mode + '-' + name + '.pdf'), bytes);
        }
        const content = normalize(bytes);
        return { name, bytes: bytes.length, normalized_sha256: sha(Buffer.from(content, 'latin1')),
          pages: (content.match(/\/Type \/Page\b/g) || []).length,
          font_files: (content.match(/\/FontFile2/g) || []).length };
      });
      assert.equal(generated.invalidImageRejected, true);
      assert.deepEqual(errors, []);
      assert.deepEqual(unexpected, []);
      results.push({ mode, files, invalid_image_rejected: true, external_requests: unexpected, page_errors: errors });
      await page.close();
    }
    for (let i = 0; i < results[0].files.length; i++) {
      assert.equal(results[0].files[i].normalized_sha256, results[1].files[i].normalized_sha256,
        'PDF output differs beyond date/document ID: ' + results[0].files[i].name);
    }
    console.log(JSON.stringify({ passed: true, browser: browser.version(), results }, null, 2));
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
module.exports = { normalize };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
