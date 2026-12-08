import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';

// Explicit classes let the shared app stylesheet override the embedded editor's
// fixed syntax colors, including text on the selected/active line.
export const appSyntaxHighlighting = syntaxHighlighting(HighlightStyle.define([
  { tag: tags.heading, class: 'op-syntax-heading' },
  { tag: tags.comment, class: 'op-syntax-comment' },
  { tag: [tags.keyword, tags.operatorKeyword, tags.bool, tags.null], class: 'op-syntax-keyword' },
  { tag: [tags.name, tags.propertyName, tags.url], class: 'op-syntax-name' },
  { tag: [tags.string, tags.monospace], class: 'op-syntax-string' },
  { tag: tags.number, class: 'op-syntax-number' },
  { tag: [tags.punctuation, tags.operator], class: 'op-syntax-punctuation' },
  { tag: tags.invalid, class: 'op-syntax-invalid' },
]));
