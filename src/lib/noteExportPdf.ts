import pdfMake from '../../third-party/pdf-runtime-roboto/generated/runtime.mjs';
import fonts from 'pdfmake/build/vfs_fonts';
import type { Content, ContentText, TDocumentDefinitions } from 'pdfmake/interfaces';
import type { Block, Inline, NoteDocument } from './noteExport';

pdfMake.addVirtualFileSystem(fonts);
pdfMake.setUrlAccessPolicy(() => false);
export async function renderPdf(doc: NoteDocument): Promise<Uint8Array> {
  const parts = (items: Inline[], maxWidth = 482): Content[] => {
    const result: Content[] = [];
    let text: ContentText[] = [];
    const flush = () => { if (text.length) { result.push({ text }); text = []; } };
    for (const part of items) {
      if (part.kind === 'text') { text.push({ text: part.text, bold: part.bold, italics: part.italic, decoration: part.strike ? 'lineThrough' : undefined, link: part.link, background: part.code ? '#eeeeee' : undefined }); continue; }
      flush();
      const image = doc.images.get(part.src);
      if (!image) { result.push({ text: `[${part.alt || part.src}]`, color: '#666666' }); continue; }
      const width = Math.min((part.width ?? image.width) * .75, image.width * .75, maxWidth, 700 * image.width / image.height);
      result.push({ image: image.dataUrl, width, margin: [0, 4, 0, 4] });
    }
    flush();
    return result.length ? result : [{ text: '' }];
  };
  const blocks = (source: Block[]): Content[] => source.map((block): Content => {
    switch (block.kind) {
      case 'paragraph': return { stack: parts(block.content), margin: [0, 0, 0, 8] };
      case 'heading': return { stack: parts(block.content), fontSize: [24, 20, 17, 14, 12, 11][(block.level ?? 1) - 1], bold: true, margin: [0, 10, 0, 6] };
      case 'code': return { text: block.text, fontSize: 9, background: '#f2f2f2', margin: [8, 6, 8, 8] };
      case 'quote': return { stack: blocks(block.children), margin: [16, 4, 0, 8], color: '#444444' };
      case 'rule': return { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 480, y2: 0, lineWidth: .5, lineColor: '#999999' }], margin: [0, 8, 0, 8] };
      case 'table': return { table: { headerRows: 1, widths: block.rows[0]?.map(() => '*') ?? [], body: block.rows.map((row, index) => row.map(cell => ({ stack: parts(cell, 460 / Math.max(1, row.length)), bold: index === 0 }))) }, layout: 'lightHorizontalLines', margin: [0, 4, 0, 8] };
      case 'list': {
        const items: Content[] = block.items.map(item => ({ stack: [...(item.checked !== undefined ? [{ text: item.checked ? '[x]' : '[ ]' }] : []), ...blocks(item.children)] }));
        return block.ordered ? { ol: items, start: block.start, margin: [0, 0, 0, 8] } : { ul: items, margin: [0, 0, 0, 8] };
      }
    }
  });
  const definition: TDocumentDefinitions = { pageSize: 'A4', pageMargins: [56.693, 56.693, 56.693, 56.693], defaultStyle: { font: 'Roboto', fontSize: 11, color: '#111111' }, content: blocks(doc.blocks) };
  // All fonts and pictures are local. Await stream creation so layout failures
  // reject normally, then keep the output bounded while consuming the stream.
  const stream = await pdfMake.createPdf(definition).getStream();
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    stream.on('data', (chunk: Uint8Array) => {
      size += chunk.length;
      if (size > 100 * 1024 * 1024) {
        stream.destroy();
        reject(new Error('Export file is too large.'));
        return;
      }
      chunks.push(chunk);
    });
    stream.on('error', reject);
    stream.on('end', () => {
      const result = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
      resolve(result);
    });
    stream.end();
  });
}
