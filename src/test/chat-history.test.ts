import { describe, expect, it } from 'vitest';
import { chatMessagePage, mergeChatMessagePages, olderMessagesCursor } from '../lib/chatHistory';

describe('chat history pages', () => {
  it('accepts legacy arrays and both casings of message page envelopes', () => {
    const messages = [{ messageId: 'one', content: 'Hello' }];
    for (const page of [messages, { messages }, { Messages: messages }, { items: messages }, { Items: messages }]) {
      expect(chatMessagePage(page)).toEqual(messages);
    }
    expect(chatMessagePage(undefined)).toEqual([]);
    expect(olderMessagesCursor({ nextCursor: 'opaque' })).toBe('opaque');
    expect(olderMessagesCursor({ NextCursor: 'opaque' })).toBe('opaque');
    for (const value of [null, undefined, '', 2]) expect(olderMessagesCursor({ nextCursor: value })).toBeUndefined();
  });

  it('keeps chronological page order without timestamps and prefers fresh copies at overlaps', () => {
    expect(mergeChatMessagePages([
      { items: [{ MessageId: 'two', content: 'fresh' }, { messageId: 'three' }] },
      { items: [{ messageId: 'one' }, { messageId: 'two', content: 'stale' }] },
    ])).toEqual([{ messageId: 'one' }, { MessageId: 'two', content: 'fresh' }, { messageId: 'three' }]);
  });

  it('does not discard legacy messages without IDs and sorts available timestamps', () => {
    expect(mergeChatMessagePages([
      [{ content: 'later', timestamp: '2026-10-10T10:00:00Z' }],
      [{ content: 'earlier', timestamp: '2026-10-09T10:00:00Z' }],
    ]).map((message) => message.content)).toEqual(['earlier', 'later']);
  });
});
