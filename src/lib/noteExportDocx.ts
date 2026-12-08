import { Document, ExternalHyperlink, HeadingLevel, ImageRun, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType, BorderStyle, LevelFormat, type ParagraphChild, type IParagraphOptions } from 'docx';
import type { Block, Inline, NoteDocument } from './noteExport';

export async function renderDocx(doc: NoteDocument): Promise<Uint8Array> {
  const levels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
  const numbering: { reference: string; levels: { level: number; format: typeof LevelFormat.DECIMAL; text: string; start: number; style: { paragraph: { indent: { left: number; hanging: number } } } }[] }[] = [];
  const runs = (parts: Inline[], maxWidth = 642): ParagraphChild[] => parts.flatMap(part => {
    if (part.kind === 'image') {
      const image = doc.images.get(part.src);
      if (!image) return new TextRun(`[${part.alt || part.src}]`);
      const width = Math.min(part.width ?? image.width, image.width, maxWidth, 972 * image.width / image.height);
      return new ImageRun({ data: image.bytes, type: image.type, transformation: { width, height: width * image.height / image.width }, altText: { name: part.alt, title: part.title ?? part.alt, description: part.alt } });
    }
    const run = part.text.split('\n').map((text, index) => new TextRun({ text, break: index ? 1 : undefined, bold: part.bold, italics: part.italic, strike: part.strike, ...(part.code ? { font: 'Consolas', shading: { fill: 'F2F2F2' } } : {}) }));
    return part.link ? new ExternalHyperlink({ children: run, link: part.link }) : run;
  });
  const blocks = (source: Block[], depth = 0): (Paragraph | Table)[] => source.flatMap((block): (Paragraph | Table)[] => {
    switch (block.kind) {
      case 'paragraph': case 'heading': return [new Paragraph({ children: runs(block.content), heading: block.kind === 'heading' ? levels[(block.level ?? 1) - 1] : undefined, indent: { left: depth * 360 }, spacing: { after: 140 }, keepNext: block.kind === 'heading' })];
      case 'code': return block.text.split('\n').map(line => new Paragraph({ children: [new TextRun({ text: line || ' ', font: 'Consolas', size: 18 })], shading: { fill: 'F2F2F2' }, spacing: { after: 0 } }));
      case 'rule': return [new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '999999' } } })];
      case 'quote': return blocks(block.children, depth + 1);
      case 'table': return [new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: block.rows.map((row, index) => new TableRow({ tableHeader: index === 0, children: row.map(cell => new TableCell({ children: [new Paragraph({ children: runs(cell, 642 / Math.max(1, row.length)) })], shading: index === 0 ? { fill: 'EEEEEE' } : undefined })) })) })];
      case 'list': {
        const reference = `list-${numbering.length}`;
        if (block.ordered) numbering.push({ reference, levels: Array.from({ length: 9 }, (_, level) => ({ level, format: LevelFormat.DECIMAL, text: `%${level + 1}.`, start: block.start, style: { paragraph: { indent: { left: 360 * (level + 1), hanging: 180 } } } })) });
        return block.items.flatMap(item => {
          let first = true;
          return item.children.flatMap(child => {
            if (child.kind !== 'paragraph' && child.kind !== 'heading') return blocks([child], depth + 1);
            const options: IParagraphOptions = first ? item.checked !== undefined ? { indent: { left: 360 * (depth + 1) } } : block.ordered ? { numbering: { reference, level: Math.min(depth, 8) } } : { bullet: { level: Math.min(depth, 8) } } : { indent: { left: 360 * (depth + 1) } };
            const prefix = first && item.checked !== undefined ? [new TextRun(item.checked ? '[x] ' : '[ ] ')] : [];
            first = false;
            return [new Paragraph({ ...options, children: [...prefix, ...runs(child.content)], spacing: { after: 100 } })];
          });
        });
      }
    }
  });
  const children = blocks(doc.blocks);
  const document = new Document({ numbering: { config: numbering }, styles: { default: { document: { run: { font: 'Arial', size: 22 } } } }, sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } }, children: children.length ? children : [new Paragraph('')] }] });
  return new Uint8Array(await Packer.toArrayBuffer(document));
}
