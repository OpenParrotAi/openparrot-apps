export interface VaultPicture {
  path: string; fileName: string; contentType: string; width: number; height: number;
  size: number; tags: string[]; version: string;
}
export interface PicturePage { items: VaultPicture[]; total: number; offset: number; limit: number }
export interface PictureQuery { workspaceId: string; query?: string; tags: string[]; offset: number }
export interface NoteImage { src: string; alt: string; title?: string; width?: number }
export function pictureFileName(src: string): string | undefined {
  const match = /^\/_pictures\/([a-zA-Z0-9][a-zA-Z0-9_.-]{0,179})$/.exec(src);
  return match?.[1];
}
export const escapeImageAttribute = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export function imageMarkdown(image: NoteImage): string {
  if (image.width) return `<img src="${escapeImageAttribute(image.src)}" alt="${escapeImageAttribute(image.alt)}"${image.title ? ` title="${escapeImageAttribute(image.title)}"` : ''} width="${image.width}">`;
  return `![${image.alt.replaceAll('\\', '\\\\').replaceAll('[', '\\[').replaceAll(']', '\\]').replaceAll('\n', ' ')}](${image.src}${image.title ? ` "${image.title.replaceAll('"', '\\"')}"` : ''})`;
}
/** Only the editor-owned, inert img subset is accepted as editable HTML. */
export function parseNoteImage(html: string): NoteImage | undefined {
  if (!/^<img\s[^<>]*\/?>$/i.test(html.trim())) return;
  const document = new DOMParser().parseFromString(html, 'text/html');
  const img = document.body.firstElementChild;
  if (!img || img.tagName !== 'IMG' || [...img.attributes].some(a => !['src', 'alt', 'title', 'width'].includes(a.name))) return;
  const src = img.getAttribute('src') ?? '';
  if (!pictureFileName(src)) return;
  const rawWidth = img.getAttribute('width');
  if (rawWidth !== null && (!/^[1-9]\d{0,3}$/.test(rawWidth) || Number(rawWidth) > 2048)) return;
  return { src, alt: img.getAttribute('alt') ?? '', title: img.getAttribute('title') ?? undefined, width: rawWidth ? Number(rawWidth) : undefined };
}
