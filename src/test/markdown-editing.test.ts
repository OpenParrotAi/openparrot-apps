import { afterEach, describe, expect, it } from 'vitest';
import { applyMarkdownAction, isMarkdownActionActive, type MarkdownAction } from '../lib/markdownEditing';
import { getLocalization, setLocalization } from '../localization/store';

afterEach(() => setLocalization({ ...getLocalization(), language: 'en' }));

describe('Markdown editing actions', () => {
  it('localizes inserted placeholders while preserving user content', () => {
    setLocalization({ ...getLocalization(), language: 'de' });
    expect(applyMarkdownAction('', 0, 0, 'bold').value).toBe('**fetter Text**');
    expect(applyMarkdownAction('', 0, 0, 'bulletList').value).toBe('- Listeneintrag');
    expect(applyMarkdownAction('', 0, 0, 'image').value).toContain('![Alternativtext]');
    expect(applyMarkdownAction('', 0, 0, 'table').value).toContain('| Spalte 1 | Spalte 2 | Spalte 3 |');
    expect(applyMarkdownAction('Keep these words', 0, 16, 'bold').value).toBe('**Keep these words**');
  });

  it.each<[MarkdownAction, string, number, number, string]>([
    ['heading1', 'Title', 0, 5, '# Title'],
    ['heading2', '# Title', 0, 7, '## Title'],
    ['heading3', 'Title', 0, 5, '### Title'],
    ['bold', 'word', 0, 4, '**word**'],
    ['italic', 'word', 0, 4, '_word_'],
    ['underline', 'word', 0, 4, '<u>word</u>'],
    ['strikethrough', 'word', 0, 4, '~~word~~'],
    ['inlineCode', 'word', 0, 4, '`word`'],
    ['link', 'word', 0, 4, '[word](https://example.com)'],
    ['bulletList', 'one\ntwo', 0, 7, '- one\n- two'],
    ['numberedList', 'one\ntwo', 0, 7, '1. one\n2. two'],
    ['checklist', 'one\ntwo', 0, 7, '- [ ] one\n- [ ] two'],
    ['quote', 'one\ntwo', 0, 7, '> one\n> two'],
    ['codeBlock', 'word', 0, 4, '```\nword\n```'],
    ['table', '', 0, 0, '| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| Value | Value | Value |\n| Value | Value | Value |'],
    ['horizontalRule', '', 0, 0, '\n\n---\n\n'],
    ['image', '', 0, 0, '![Alt text](https://example.com/image.png)'],
  ])('%s produces the expected Markdown', (action, value, from, to, expected) => {
    expect(applyMarkdownAction(value, from, to, action).value).toBe(expected);
  });

  it('inserts local date and time and cleans common Markdown forms', () => {
    expect(applyMarkdownAction('', 0, 0, 'dateTime', new Date(2026, 7, 8, 17, 21)).value).toBe('2026-08-08 17:21');
    expect(applyMarkdownAction('##Title  \n\n\n* item  \n3) next', 0, 0, 'cleanup').value).toBe('## Title\n\n- item\n1. next');
  });

  it('preserves selected content and reports active wrappers and line styles', () => {
    const bold = applyMarkdownAction('word', 0, 4, 'bold');
    expect(bold).toMatchObject({ value: '**word**', anchor: 2, head: 6 });
    expect(isMarkdownActionActive(bold.value, 0, bold.value.length, 'bold')).toBe(true);
    expect(isMarkdownActionActive('- item', 2, 2, 'bulletList')).toBe(true);
  });
});
