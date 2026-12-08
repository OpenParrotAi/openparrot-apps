import { imageSchema } from '@milkdown/kit/preset/commonmark';
import { $prose, $remark } from '@milkdown/kit/utils';
import { NodeSelection, Plugin } from '@milkdown/kit/prose/state';
import type { NodeView, EditorView } from '@milkdown/kit/prose/view';
import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { api } from './ipc';
import { imageMarkdown, parseNoteImage, pictureFileName } from './pictures';
import { t } from '../localization/translate';

export const vaultImageSchema = imageSchema.extendSchema(previous => ctx => ({
  ...previous(ctx),
  attrs: { ...previous(ctx).attrs, width: { default: null } },
  parseMarkdown: {
    match: node => node.type === 'image',
    runner: (state, node, type) => { state.addNode(type, { src: node.url, alt: node.alt ?? '', title: node.title ?? '', width: node.width ?? null }); },
  },
  toMarkdown: {
    match: node => node.type.name === 'image',
    runner: (state, node) => {
      if (node.attrs.width) state.addNode('html', undefined, imageMarkdown({ src: node.attrs.src, alt: node.attrs.alt, title: node.attrs.title, width: node.attrs.width }));
      else state.addNode('image', undefined, undefined, { url: node.attrs.src, alt: node.attrs.alt, title: node.attrs.title });
    },
  },
}));

interface MarkdownNode { type: string; value?: string; children?: MarkdownNode[]; [key: string]: unknown }
export function transformPictureHtml(node: MarkdownNode): void {
  node.children = node.children?.map(child => {
    if (child.type === 'html') {
      const image = parseNoteImage(child.value ?? '');
      if (image) {
        const result: MarkdownNode = { type: 'image', url: image.src, alt: image.alt, title: image.title, width: image.width };
        return node.type === 'root' || node.type === 'blockquote' || node.type === 'listItem' ? { type: 'paragraph', children: [result] } : result;
      }
    }
    if (child.children) transformPictureHtml(child);
    return child;
  });
}
export const pictureHtmlRemark = $remark('vaultPictureHtml', () => () => tree => { transformPictureHtml(tree as MarkdownNode); });

function pictureNodeView(initial: ProseNode, view: EditorView, getPos: () => number | undefined, workspaceId?: string): NodeView {
  let node = initial;
  let disposed = false;
  let url: string | undefined;
  let naturalWidth = 2048;
  const dom = document.createElement('span');
  dom.className = 'vault-picture-node';
  dom.contentEditable = 'false';
  const img = document.createElement('img');
  img.alt = node.attrs.alt;
  img.style.display = 'none';
  const placeholder = document.createElement('span');
  placeholder.textContent = `[${node.attrs.alt || t('Image')}]`;
  const controls = document.createElement('span');
  controls.className = 'vault-picture-controls';
  controls.hidden = true;
  const label = document.createElement('label');
  label.textContent = t('Picture width (px)');
  const input = document.createElement('input');
  input.disabled = true;
  input.type = 'number'; input.min = '1'; input.max = '2048'; input.setAttribute('aria-label', t('Picture width (px)'));
  label.append(input);
  const reset = document.createElement('button'); reset.type = 'button'; reset.textContent = t('Original size');
  const handle = document.createElement('button'); handle.type = 'button'; handle.textContent = '↔'; handle.setAttribute('aria-label', t('Resize picture')); handle.style.touchAction = 'none';
  const apply = (width: number | null) => {
    const pos = getPos();
    if (disposed || !view.editable || pos === undefined || view.state.doc.nodeAt(pos)?.type.name !== 'image') return;
    view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, width }));
  };
  const updateSize = () => {
    img.style.width = node.attrs.width ? `${Math.min(node.attrs.width, naturalWidth)}px` : '';
    input.value = String(node.attrs.width ?? naturalWidth);
    input.max = String(naturalWidth);
  };
  input.onchange = () => { if (Number.isFinite(input.valueAsNumber)) apply(Math.max(1, Math.min(naturalWidth, Math.round(input.valueAsNumber)))); else updateSize(); };
  reset.disabled = true; handle.disabled = true;
  reset.onclick = () => apply(null);
  handle.onpointerdown = event => {
    event.preventDefault();
    const start = event.clientX;
    const width = img.getBoundingClientRect().width;
    handle.setPointerCapture(event.pointerId);
    let next = width;
    handle.onpointermove = move => { next = Math.max(1, Math.min(naturalWidth, Math.round(width + move.clientX - start))); img.style.width = `${next}px`; input.value = String(next); };
    handle.onpointerup = () => { handle.onpointermove = null; handle.onpointerup = null; apply(next); };
    handle.onpointercancel = () => { handle.onpointermove = null; handle.onpointerup = null; updateSize(); };
  };
  dom.onmousedown = event => {
    if (event.target instanceof globalThis.Node && controls.contains(event.target)) return;
    const pos = getPos();
    if (pos === undefined) return;
    event.preventDefault();
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
    view.focus();
  };
  controls.append(label, reset, handle);
  dom.append(img, placeholder, controls);
  updateSize();
  const fileName = pictureFileName(node.attrs.src);
  if (workspaceId && fileName) void api.fetchPicture(workspaceId, fileName).then(data => {
    if (disposed || !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(data.mediaType)) return;
    url = URL.createObjectURL(new Blob([Uint8Array.from(atob(data.base64Data), c => c.charCodeAt(0))], { type: data.mediaType }));
    img.onload = () => {
      if (disposed) return;
      naturalWidth = Math.min(2048, img.naturalWidth);
      input.disabled = false; reset.disabled = false; handle.disabled = false;
      img.style.display = 'inline'; placeholder.remove(); updateSize();
    };
    img.src = url;
  }).catch(() => { /* Keep the accessible placeholder. */ });
  return {
    dom,
    update(next) { if (next.type !== node.type || next.attrs.src !== node.attrs.src) return false; node = next; img.alt = node.attrs.alt; updateSize(); return true; },
    selectNode() { dom.classList.add('ProseMirror-selectednode'); controls.hidden = !view.editable || !workspaceId || !fileName; },
    deselectNode() { dom.classList.remove('ProseMirror-selectednode'); controls.hidden = true; },
    stopEvent(event) { return event.target instanceof globalThis.Node && controls.contains(event.target); },
    ignoreMutation() { return true; },
    destroy() { disposed = true; img.onload = null; if (url) URL.revokeObjectURL(url); },
  };
}
export const pictureViews = (workspaceId?: string) => $prose(() => new Plugin({ props: { nodeViews: { image: (node, view, getPos) => pictureNodeView(node, view, getPos, workspaceId) } } }));
