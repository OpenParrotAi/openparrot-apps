import { marked, type Token, type Tokens } from 'marked';
import { api } from './ipc';
import { parseNoteImage, pictureFileName, type NoteImage } from './pictures';

export type NoteFormat = 'markdown' | 'docx' | 'pdf';
export interface SaveWorkspaceNoteAsRequest { language?: 'en' | 'de'; fileName: string; format: NoteFormat; base64Data: string }
export type SaveNoteResult = { status: 'cancelled' } | { status: 'saved'; fileName: string };
export interface TextPart { kind: 'text'; text: string; bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; link?: string }
export interface ImagePart extends NoteImage { kind: 'image' }
export type Inline = TextPart | ImagePart;
export type Block = { kind: 'paragraph' | 'heading'; content: Inline[]; level?: number }
  | { kind: 'code'; text: string } | { kind: 'quote'; children: Block[] }
  | { kind: 'list'; ordered: boolean; start: number; items: { checked?: boolean; children: Block[] }[] }
  | { kind: 'table'; rows: Inline[][][] } | { kind: 'rule' };
export interface ExportImage { bytes: Uint8Array; dataUrl: string; type: 'png' | 'jpg'; width: number; height: number }
export interface NoteDocument { blocks: Block[]; images: Map<string, ExportImage>; warnings: string[] }
const MAX_SOURCE = 10 * 1024 * 1024;
const MAX_OUTPUT = 100 * 1024 * 1024;
function plain(value: string) { const el = document.createElement('textarea'); el.innerHTML = value; return el.value; }
function safeLink(href: string) { return /^(https?:\/\/|mailto:)/i.test(href) && ![...href].some(char => char.charCodeAt(0) < 32) ? href : undefined; }
function inline(tokens: Token[], style: Partial<TextPart> = {}, depth = 0): Inline[] {
  if (depth > 32) throw new Error('The document is nested too deeply.');
  return tokens.flatMap((token): Inline[] => {
    switch (token.type) {
      case 'strong': return inline((token as Tokens.Strong).tokens, { ...style, bold: true }, depth + 1);
      case 'em': return inline((token as Tokens.Em).tokens, { ...style, italic: true }, depth + 1);
      case 'del': return inline((token as Tokens.Del).tokens, { ...style, strike: true }, depth + 1);
      case 'link': return inline((token as Tokens.Link).tokens, { ...style, link: safeLink((token as Tokens.Link).href) }, depth + 1);
      case 'image': { const image = token as Tokens.Image; return [{ kind: 'image', src: image.href, alt: plain(image.text), title: image.title ?? undefined }]; }
      case 'html': { const image = parseNoteImage(token.raw.trim()); return image ? [{ kind: 'image', ...image }] : [{ ...style, kind: 'text', text: token.raw }]; }
      case 'br': return [{ ...style, kind: 'text', text: '\n' }];
      case 'codespan': return [{ ...style, kind: 'text', text: plain((token as Tokens.Codespan).text), code: true }];
      default: return [{ ...style, kind: 'text', text: plain('text' in token ? String(token.text) : token.raw) }];
    }
  });
}
export function parseNoteBlocks(tokens: Token[], depth = 0): Block[] {
  if (depth > 32) throw new Error('The document is nested too deeply.');
  return tokens.flatMap((token): Block[] => {
    switch (token.type) {
      case 'space': return [];
      case 'heading': { const t = token as Tokens.Heading; return [{ kind: 'heading', level: t.depth, content: inline(t.tokens) }]; }
      case 'paragraph': case 'text': { const t = token as Tokens.Paragraph; return [{ kind: 'paragraph', content: inline(t.tokens ?? marked.Lexer.lexInline(t.text)) }]; }
      case 'blockquote': return [{ kind: 'quote', children: parseNoteBlocks((token as Tokens.Blockquote).tokens, depth + 1) }];
      case 'code': return [{ kind: 'code', text: (token as Tokens.Code).text }];
      case 'hr': return [{ kind: 'rule' }];
      case 'list': { const t = token as Tokens.List; return [{ kind: 'list', ordered: t.ordered, start: Number(t.start) || 1, items: t.items.map(item => ({ checked: item.task ? item.checked : undefined, children: parseNoteBlocks(item.tokens, depth + 1) })) }]; }
      case 'table': { const t = token as Tokens.Table; return [{ kind: 'table', rows: [t.header, ...t.rows].map(row => row.map(cell => inline(cell.tokens))) }]; }
      case 'html': { const image = parseNoteImage(token.raw.trim()); return [{ kind: 'paragraph', content: image ? [{ kind: 'image', ...image }] : [{ kind: 'text', text: token.raw }] }]; }
      default: return [{ kind: 'paragraph', content: [{ kind: 'text', text: token.raw }] }];
    }
  });
}
function imageReferences(blocks: Block[]): ImagePart[] {
  return blocks.flatMap(block => {
    if (block.kind === 'quote') return imageReferences(block.children);
    if (block.kind === 'list') return block.items.flatMap(item => imageReferences(item.children));
    if (block.kind === 'table') return block.rows.flat(2).filter((part): part is ImagePart => part.kind === 'image');
    if (block.kind === 'paragraph' || block.kind === 'heading') return block.content.filter((part): part is ImagePart => part.kind === 'image');
    return [];
  });
}
async function decodeImage(base64: string, mediaType: string): Promise<ExportImage> {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const dataUrl = `data:${mediaType};base64,${base64}`;
  const img = new Image();
  await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('Invalid picture')); img.src = dataUrl; });
  if (!img.naturalWidth || img.naturalWidth * img.naturalHeight > 40_000_000) throw new Error('Invalid picture size');
  if (mediaType === 'image/png' || mediaType === 'image/jpeg') return { bytes, dataUrl, type: mediaType === 'image/png' ? 'png' : 'jpg', width: img.naturalWidth, height: img.naturalHeight };
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 2048 / img.naturalWidth, 2048 / img.naturalHeight);
  canvas.width = Math.round(img.naturalWidth * scale); canvas.height = Math.round(img.naturalHeight * scale);
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const normalized = canvas.toDataURL('image/png');
  return { bytes: Uint8Array.from(atob(normalized.split(',')[1]!), c => c.charCodeAt(0)), dataUrl: normalized, type: 'png', width: canvas.width, height: canvas.height };
}
export async function prepareNoteDocument(content: string, workspaceId: string): Promise<NoteDocument> {
  if (new TextEncoder().encode(content).length > MAX_SOURCE) throw new Error('The Markdown note is too large.');
  const blocks = parseNoteBlocks(marked.lexer(content));
  const images = new Map<string, ExportImage>();
  const warnings = new Set<string>();
  let total = 0;
  for (const reference of imageReferences(blocks)) {
    if (images.has(reference.src) || warnings.has(reference.src)) continue;
    const fileName = pictureFileName(reference.src);
    if (!fileName) { warnings.add(reference.src); continue; }
    try {
      const data = await api.fetchPicture(workspaceId, fileName);
      if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(data.mediaType) || data.base64Data.length > 28_000_000) throw new Error('Unsupported picture');
      const image = await decodeImage(data.base64Data, data.mediaType);
      total += image.bytes.length;
      images.set(reference.src, image);
    } catch { warnings.add(reference.src); }
    if (total > 50 * 1024 * 1024) throw new Error('The document contains too much image data.');
  }
  return { blocks, images, warnings: [...warnings] };
}
export async function generateNoteFile(format: NoteFormat, content: string, workspaceId: string): Promise<{ bytes: Uint8Array; warnings: string[] }> {
  if (new TextEncoder().encode(content).length > MAX_SOURCE) throw new Error('The Markdown note is too large.');
  if (format === 'markdown') return { bytes: new TextEncoder().encode(content), warnings: [] };
  const doc = await prepareNoteDocument(content, workspaceId);
  const bytes = format === 'docx' ? await (await import('./noteExportDocx')).renderDocx(doc) : await (await import('./noteExportPdf')).renderPdf(doc);
  if (bytes.length > MAX_OUTPUT) throw new Error('The generated document is too large.');
  return { bytes, warnings: doc.warnings };
}
export function bytesToBase64(bytes: Uint8Array) {
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 32768) chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 32768)));
  return btoa(chunks.join(''));
}
