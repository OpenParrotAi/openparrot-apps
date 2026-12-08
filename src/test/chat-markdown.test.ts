import { describe, expect, it } from 'vitest';
import { normalizeAssistantChatMarkdown } from '../lib/chatMarkdown';

describe('normalizeAssistantChatMarkdown', () => {
  it('decodes escaped Unix and Windows line endings left in assistant Markdown', () => {
    expect(normalizeAssistantChatMarkdown('Summary\\n\\n**Relevance:** Critical\\r\\n**Action:** Update'))
      .toBe('Summary\n\n**Relevance:** Critical\n**Action:** Update');
  });

  it('preserves doubled escapes used as technical text', () => {
    expect(normalizeAssistantChatMarkdown(String.raw`Use \\n or \\r in the expression.`))
      .toBe(String.raw`Use \\n or \\r in the expression.`);
  });
});
