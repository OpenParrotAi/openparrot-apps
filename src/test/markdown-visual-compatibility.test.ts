import { describe, expect, it } from 'vitest';
import { markdownVisualCompatibility } from '../lib/markdownVisualCompatibility';

describe('markdownVisualCompatibility', () => {
  it.each([
    '# Heading\n\nParagraph with **bold**, [link](https://example.com), and `code`.',
    '- Parent\n  - Child\n\n- [ ] Open\n- [x] Done',
    '| A | B |\n| --- | --- |\n| 1 | 2 |',
    '![Existing image](https://example.com/image.png)',
  ])('accepts Markdown supported by the visual editor', (markdown) => {
    expect(markdownVisualCompatibility(markdown)).toEqual({ supported: true });
  });

  it.each([
    ['---\ntitle: Notes\n---\n# Notes', 'document metadata'],
    ['Text with <u>underlining</u>.', 'embedded HTML'],
    ['A statement.[^source]\n\n[^source]: Reference', 'footnotes'],
    ['::: warning\nCareful\n:::', 'Markdown directives'],
    ['The value is $x + 1$.', 'mathematical notation'],
  ])('keeps %s in the Markdown source editor', (markdown, reason) => {
    expect(markdownVisualCompatibility(markdown)).toEqual({ supported: false, reason });
  });

  it('does not mistake angle-bracket URLs for embedded HTML', () => {
    expect(markdownVisualCompatibility('<https://openparrot.ai>')).toEqual({ supported: true });
  });

  it.each([
    '<br />',
    '  <br>',
    '> <br />',
    '> > * [ ] <br />',
    '## <br />',
    '* <br />',
    '* [ ] <br />',
    '  - [x] <br>',
    '1. <br/>',
  ])('accepts Milkdown empty-block placeholders: %s', (markdown) => {
    expect(markdownVisualCompatibility(markdown)).toEqual({ supported: true });
  });

  it('still rejects line breaks used as embedded HTML in document content', () => {
    expect(markdownVisualCompatibility('First line<br />Second line')).toEqual({
      supported: false,
      reason: 'embedded HTML',
    });
  });

  it('rejects a line-break tag following real quote content', () => {
    expect(markdownVisualCompatibility('> Text <br />')).toEqual({
      supported: false,
      reason: 'embedded HTML',
    });
  });
});
