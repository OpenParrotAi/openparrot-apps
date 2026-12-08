import { parseNoteImage } from './pictures';
import type { MessageKey } from '../localization/messages';

export type MarkdownVisualCompatibility =
  | { supported: true }
  | { supported: false; reason: MessageKey };

const unsupportedMarkdown: Array<{ pattern: RegExp; reason: MessageKey }> = [
  { pattern: /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, reason: 'document metadata' },
  { pattern: /^\uFEFF?\+\+\+[ \t]*\r?\n[\s\S]*?\r?\n\+\+\+[ \t]*(?:\r?\n|$)/, reason: 'document metadata' },
  { pattern: /<!--[\s\S]*?-->|<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^>]*)?\/?>/, reason: 'embedded HTML' },
  { pattern: /(?:^|\n)[ \t]*\[\^[^\]]+\]:|\[\^[^\]]+\]/, reason: 'footnotes' },
  { pattern: /(?:^|\n)[ \t]*:::[A-Za-z_-]*/, reason: 'Markdown directives' },
  { pattern: /(?:^|\n)[ \t]*\$\$|\\\(|\\\[|\$[^\n$]+\$/, reason: 'mathematical notation' },
];

export function markdownVisualCompatibility(value: string): MarkdownVisualCompatibility {
  // Milkdown serializes a newly created, still-empty paragraph or list item
  // (including nested quotes and headings) with a single `<br />` placeholder.
  // It is editor-owned structure rather than embedded user HTML and is safe to
  // parse again after saving the draft.
  const sourceToCheck = value.replace(/<img\b[^>]*>/gi, html => parseNoteImage(html) ? '' : html).replace(
    /^[ \t]*(?:>[ \t]*)*(?:(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?|#{1,6}[ \t]+)?<br[ \t]*\/?>[ \t]*$/gim,
    '',
  );
  const match = unsupportedMarkdown.find(({ pattern }) => pattern.test(sourceToCheck));
  return match
    ? { supported: false, reason: match.reason }
    : { supported: true };
}
