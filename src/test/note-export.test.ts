import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { marked } from 'marked';
import { unzipSync } from 'fflate';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { generateNoteFile, parseNoteBlocks, prepareNoteDocument, type NoteDocument } from '../lib/noteExport';
import { renderDocx } from '../lib/noteExportDocx';
import { renderPdf } from '../lib/noteExportPdf';
import { installApi, tauriApi } from '../lib/ipc';
import { createMockApi } from '../lib/mockApi';
import { installBrowserWorkers } from './browserWorker';

let restoreWorkers: () => void;
beforeAll(() => { restoreWorkers = installBrowserWorkers(); });
afterAll(() => restoreWorkers());

afterEach(() => installApi(tauriApi));
const sample = '# Übersicht\n\nHello **bold** and [website](https://example.org).\n\n> A quote\n\n3. First\n4. Second\n   - Child\n\n- [x] Done\n\n| Name | Value |\n| --- | --- |\n| Größe | 42 |\n\n```text\nconst value = 42;\n```';
const pixel = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII='), c => c.charCodeAt(0));
function document(): NoteDocument {
  return { blocks: parseNoteBlocks(marked.lexer(sample + '\n\n<img src="/_pictures/test.png" alt="Diagram" width="100">')), images: new Map([['/_pictures/test.png', { type: 'png', bytes: pixel, dataUrl: 'data:image/png;base64,' + btoa(String.fromCharCode(...pixel)), width: 200, height: 100 }]]), warnings: [] };
}
describe('note export', () => {
  it('preserves UTF-8 Markdown and never retrieves pictures for the Markdown format', async () => {
    const fetchPicture = vi.fn(); installApi(createMockApi({ fetchPicture }));
    const source = sample + '\n\n![Bild](/_pictures/test.png)';
    const result = await generateNoteFile('markdown', source, 'vault');
    expect(new TextDecoder().decode(result.bytes)).toBe(source);
    expect(fetchPicture).not.toHaveBeenCalled();
  });
  it('blocks external image fetches and reports missing images once', async () => {
    const fetchPicture = vi.fn(async () => { throw new Error('404'); });
    installApi(createMockApi({ fetchPicture }));
    const result = await prepareNoteDocument('![Missing](/_pictures/missing.png) ![Again](/_pictures/missing.png) ![External](https://private.example/image.png)', 'vault');
    expect(fetchPicture).toHaveBeenCalledExactlyOnceWith('vault', 'missing.png');
    expect(result.warnings).toHaveLength(2);
  });
  it('creates editable DOCX with a table, numbering, embedded image and its selected width', async () => {
    const bytes = await renderDocx(document());
    const zip = unzipSync(bytes);
    const xml = new TextDecoder().decode(zip['word/document.xml']);
    expect(xml).toContain('Übersicht'); expect(xml).toContain('<w:tbl>'); expect(xml).toContain('cx="952500"');
    expect(xml).not.toMatch(/<w:p[^>]*>\s*<w:p[ >]/);
    expect(Object.keys(zip).some(name => name.startsWith('word/media/') && name.endsWith('.png'))).toBe(true);
    expect(new TextDecoder().decode(zip['word/numbering.xml'])).toContain('w:start w:val="3"');
  });
  it('creates a multipage PDF with selectable Unicode text and embedded fonts', async () => {
    const doc = document();
    doc.images.clear(); // missing picture becomes an accessible text placeholder
    doc.blocks.push(...Array.from({ length: 90 }, () => ({ kind: 'paragraph' as const, content: [{ kind: 'text' as const, text: 'Zusätzlicher Absatz über mehrere Seiten.' }] })));
    const bytes = await renderPdf(doc);
    expect(new TextDecoder().decode(bytes.subarray(0, 5))).toBe('%PDF-');
    const binary = Buffer.from(bytes).toString('latin1');
    expect(binary).toContain('/FontFile2');
    const folder = mkdtempSync(join(tmpdir(), 'openparrot-export-'));
    try {
      writeFileSync(join(folder, 'note.pdf'), bytes);
      const result = spawnSync('pdftotext', [join(folder, 'note.pdf'), join(folder, 'note.txt')]);
      if (result.error && 'code' in result.error && result.error.code === 'ENOENT') return; // optional independent reader
      expect(result.status).toBe(0);
      const text = readFileSync(join(folder, 'note.txt'), 'utf8');
      expect(text).toContain('Übersicht'); expect(text).toContain('Größe'); expect(text.split('\f').length).toBeGreaterThan(2);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });
  it('embeds image data in the PDF without external references', async () => {
    const bytes = await renderPdf(document());
    expect(Buffer.from(bytes).toString('latin1')).toContain('/Subtype /Image');
    expect(Buffer.from(bytes).toString('latin1')).toContain('/SMask');
  });
  it('rejects invalid image data during asynchronous PDF creation', async () => {
    const doc = document();
    doc.images.get('/_pictures/test.png')!.dataUrl = 'data:image/png;base64,AA==';
    await expect(renderPdf(doc)).rejects.toBeDefined();
  });
  it('rejects oversized source before conversion', async () => {
    await expect(generateNoteFile('pdf', 'x'.repeat(10 * 1024 * 1024 + 1), 'vault')).rejects.toThrow('too large');
  });
});
