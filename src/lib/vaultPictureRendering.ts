import { api } from './ipc';
import { escapeImageAttribute, pictureFileName, type NoteImage } from './pictures';

export function picturePlaceholder(image: NoteImage) {
  const alt = escapeImageAttribute(image.alt || image.title || image.src);
  if (!pictureFileName(image.src)) return `<span class="note-picture-placeholder">[${alt}]</span>`;
  return `<span class="note-picture"><img data-picture-src="${escapeImageAttribute(image.src)}" alt="${alt}"${image.width ? ` width="${image.width}"` : ''}><span class="note-picture-placeholder">[${alt}]</span></span>`;
}
export function hydratePictures(root: HTMLElement, workspaceId: string) {
  let live = true;
  const urls: string[] = [];
  const load = async (img: HTMLImageElement) => {
    const name = pictureFileName(img.dataset.pictureSrc ?? '');
    if (!name) return;
    try {
      const data = await api.fetchPicture(workspaceId, name);
      if (!live || !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(data.mediaType)) return;
      const bytes = Uint8Array.from(atob(data.base64Data), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: data.mediaType }));
      urls.push(url);
      img.onload = () => { if (live) {
        if (img.hasAttribute('width')) img.style.width = `${Math.min(Number(img.getAttribute('width')), img.naturalWidth)}px`;
        img.style.display = 'inline'; img.nextElementSibling?.remove();
      } };
      img.style.display = 'none';
      img.src = url;
    } catch { /* The descriptive placeholder remains available. */ }
  };
  const images = [...root.querySelectorAll<HTMLImageElement>('img[data-picture-src]')];
  const observer = window.IntersectionObserver ? new IntersectionObserver(entries => {
    entries.filter(e => e.isIntersecting).forEach(e => { observer?.unobserve(e.target); void load(e.target as HTMLImageElement); });
  }) : undefined;
  images.forEach(img => { if (observer) observer.observe(img); else void load(img); });
  return () => { live = false; observer?.disconnect(); images.forEach(img => { img.onload = null; }); urls.forEach(url => URL.revokeObjectURL(url)); };
}
