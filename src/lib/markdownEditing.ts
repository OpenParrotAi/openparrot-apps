import { t } from '../localization/translate';

export type MarkdownAction =
  | 'heading1' | 'heading2' | 'heading3'
  | 'bold' | 'italic' | 'underline' | 'strikethrough' | 'inlineCode' | 'link'
  | 'bulletList' | 'numberedList' | 'checklist' | 'quote' | 'codeBlock'
  | 'table' | 'horizontalRule' | 'image' | 'dateTime' | 'cleanup';

export interface MarkdownEditResult {
  value: string;
  anchor: number;
  head: number;
}

const normalizedRange = (value: string, from: number, to: number) => ({
  from: Math.max(0, Math.min(from, to, value.length)),
  to: Math.max(0, Math.min(Math.max(from, to), value.length)),
});

function replaceRange(value: string, from: number, to: number, replacement: string, selectFrom?: number, selectTo?: number): MarkdownEditResult {
  const next = `${value.slice(0, from)}${replacement}${value.slice(to)}`;
  const anchor = selectFrom ?? from + replacement.length;
  return { value: next, anchor, head: selectTo ?? anchor };
}

function wrap(value: string, from: number, to: number, prefix: string, suffix: string, placeholder: string) {
  const selected = value.slice(from, to);
  if (selected && selected.startsWith(prefix) && selected.endsWith(suffix) && selected.length >= prefix.length + suffix.length) {
    const unwrapped = selected.slice(prefix.length, selected.length - suffix.length);
    return replaceRange(value, from, to, unwrapped, from, from + unwrapped.length);
  }
  const content = selected || placeholder;
  return replaceRange(value, from, to, `${prefix}${content}${suffix}`, from + prefix.length, from + prefix.length + content.length);
}

function selectedLineRange(value: string, from: number, to: number) {
  const start = from <= 0 ? 0 : value.lastIndexOf('\n', from - 1) + 1;
  const nextBreak = value.indexOf('\n', to);
  return { from: start, to: nextBreak === -1 ? value.length : nextBreak };
}

function mapLines(value: string, from: number, to: number, mapper: (line: string, index: number) => string, placeholder = t("Text")) {
  if (!value || from === to) return replaceRange(value, from, to, mapper(placeholder, 0));
  const range = selectedLineRange(value, from, to);
  const replacement = value.slice(range.from, range.to).split('\n').map(mapper).join('\n');
  return replaceRange(value, range.from, range.to, replacement);
}

const stripListPrefix = (line: string) => line
  .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, '')
  .replace(/^\s*[-*+]\s+/, '')
  .replace(/^\s*\d+[.)]\s+/, '');

function insertTable(value: string, from: number, to: number) {
  const selected = value.slice(from, to);
  let replacement = t('| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| Value | Value | Value |\n| Value | Value | Value |');
  const rows = selected.trim().split('\n');
  if (selected.includes('\t') && rows.length >= 2 && rows.every((row) => row.includes('\t'))) {
    const cells = rows.map((row) => row.split('\t').map((cell) => cell.trim()));
    const count = Math.max(...cells.map((row) => row.length));
    const padded = cells.map((row) => [...row, ...Array.from({ length: count - row.length }, () => '')]);
    replacement = [
      `| ${padded[0]!.join(' | ')} |`,
      `| ${Array.from({ length: count }, () => '---').join(' | ')} |`,
      ...padded.slice(1).map((row) => `| ${row.join(' | ')} |`),
    ].join('\n');
  }
  return replaceRange(value, from, to, replacement);
}

function cleanup(value: string, cursor: number): MarkdownEditResult {
  const result: string[] = [];
  let inFence = false;
  let numberedIndex = 1;
  let previousBlank = false;
  for (const rawLine of value.split('\n')) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    const fence = trimmed.startsWith('```') || trimmed.startsWith('~~~');
    if (fence) inFence = !inFence;
    let normalized = line;
    if (!inFence && !fence) {
      if (!trimmed) normalized = '';
      else {
        const numbered = line.match(/^(\s*)\d+[.)]\s+(.*)$/);
        const checklist = line.match(/^(\s*)[-*+]\s*\[\s*([xX ])\s*\]\s*(.*)$/);
        const bullet = line.match(/^(\s*)[-*+]\s+(.*)$/);
        const heading = trimmed.match(/^(#{1,6})\s*(.*?)\s*$/);
        const quote = trimmed.match(/^>\s*(.*)$/);
        if (numbered) normalized = `${numbered[1]}${numberedIndex++}. ${numbered[2]!.trim()}`;
        else {
          numberedIndex = 1;
          if (checklist) normalized = `${checklist[1]}- [${checklist[2]!.trim() ? 'x' : ' '}] ${checklist[3]!.trim()}`;
          else if (bullet) normalized = `${bullet[1]}- ${bullet[2]!.trim()}`;
          else if (heading) normalized = `${heading[1]} ${heading[2]}`;
          else if (quote) normalized = `> ${quote[1]!.trim()}`;
          else if (/^-{3,}$/.test(trimmed)) normalized = '---';
        }
      }
    }
    const blank = !normalized.trim();
    if (blank && previousBlank) continue;
    result.push(normalized);
    previousBlank = blank;
  }
  const next = result.join('\n').trim();
  const position = Math.min(cursor, next.length);
  return { value: next, anchor: position, head: position };
}

export function applyMarkdownAction(value: string, rawFrom: number, rawTo: number, action: MarkdownAction, now = new Date()): MarkdownEditResult {
  const { from, to } = normalizedRange(value, rawFrom, rawTo);
  switch (action) {
    case 'bold': return wrap(value, from, to, '**', '**', t("bold text"));
    case 'italic': return wrap(value, from, to, '_', '_', t("italic text"));
    case 'underline': return wrap(value, from, to, '<u>', '</u>', t("underlined text"));
    case 'strikethrough': return wrap(value, from, to, '~~', '~~', t("struck text"));
    case 'inlineCode': return wrap(value, from, to, '`', '`', t("code"));
    case 'link': return wrap(value, from, to, '[', '](https://example.com)', t("link text"));
    case 'image': return replaceRange(value, from, to, `![${t('Alt text')}](https://example.com/image.png)`);
    case 'heading1': case 'heading2': case 'heading3': {
      const prefix = action === 'heading1' ? '# ' : action === 'heading2' ? '## ' : '### ';
      return mapLines(value, from, to, (line) => `${prefix}${line.replace(/^\s{0,3}#{1,6}\s+/, '')}`);
    }
    case 'bulletList': return mapLines(value, from, to, (line) => `- ${stripListPrefix(line)}`, t("List item"));
    case 'numberedList': return mapLines(value, from, to, (line, index) => `${index + 1}. ${stripListPrefix(line)}`, t("List item"));
    case 'checklist': return mapLines(value, from, to, (line) => `- [ ] ${stripListPrefix(line)}`, t("List item"));
    case 'quote': return mapLines(value, from, to, (line) => `> ${line.replace(/^\s*>\s?/, '')}`, t("Quote"));
    case 'codeBlock': {
      const selected = value.slice(from, to);
      const content = selected || t("code");
      const result = replaceRange(value, from, to, `\`\`\`\n${content}\n\`\`\``);
      return selected ? result : { ...result, anchor: from + 4, head: from + 4 + content.length };
    }
    case 'table': return insertTable(value, from, to);
    case 'horizontalRule': return replaceRange(value, from, to, '\n\n---\n\n');
    case 'dateTime': {
      const pad = (part: number) => String(part).padStart(2, '0');
      return replaceRange(value, from, to, `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`);
    }
    case 'cleanup': return cleanup(value, from);
  }
}

export function isMarkdownActionActive(value: string, rawFrom: number, rawTo: number, action: MarkdownAction) {
  const { from, to } = normalizedRange(value, rawFrom, rawTo);
  const selected = value.slice(from, to);
  const line = value.slice(selectedLineRange(value, from, to).from, selectedLineRange(value, from, to).to).split('\n')[0] ?? '';
  const wrappers: Partial<Record<MarkdownAction, [string, string]>> = {
    bold: ['**', '**'], italic: ['_', '_'], underline: ['<u>', '</u>'], strikethrough: ['~~', '~~'], inlineCode: ['`', '`'],
  };
  const wrapper = wrappers[action];
  if (wrapper) return Boolean(selected) && selected.startsWith(wrapper[0]) && selected.endsWith(wrapper[1]);
  if (action === 'heading1') return /^#\s+/.test(line);
  if (action === 'heading2') return /^##\s+/.test(line);
  if (action === 'heading3') return /^###\s+/.test(line);
  if (action === 'bulletList') return /^\s*[-*+]\s+/.test(line) && !/^\s*[-*+]\s+\[/.test(line);
  if (action === 'numberedList') return /^\s*\d+[.)]\s+/.test(line);
  if (action === 'checklist') return /^\s*[-*+]\s+\[[ xX]\]\s+/.test(line);
  if (action === 'quote') return /^\s*>\s?/.test(line);
  return false;
}
