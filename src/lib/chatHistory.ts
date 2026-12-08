import { asList, asRecord, idOf, type ChatMessage } from '../types';
import { chronologicalMessages } from './chatOptimism';

export const chatMessagePage = (page: unknown) => asList<ChatMessage>(page, 'messages', 'Messages', 'items', 'Items');

export function olderMessagesCursor(page: unknown): string | undefined {
  const record = asRecord(page);
  const cursor = record.nextCursor ?? record.NextCursor;
  return typeof cursor === 'string' && cursor.length > 0 ? cursor : undefined;
}

export function mergeChatMessagePages(pages: readonly unknown[]): ChatMessage[] {
  const seen = new Set<string>();
  // Prefer the newest page when a message occurs at overlapping page boundaries.
  const uniquePages = pages.map((page) => chatMessagePage(page).filter((message) => {
    const id = idOf(message, 'messageId', 'MessageId', 'id');
    if (!id) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }));
  return chronologicalMessages(uniquePages.reverse().flat());
}
