import type { MessageKey } from './messages';
import { t } from './translate';

const statusMessages: Record<string, MessageKey> = {
  pending: 'Indexing pending',
  ready: 'Ready',
  text: 'Text search only',
  partial: 'Partially indexed',
  available: 'available',
  unavailable: 'Unavailable',
  unsupported: 'Unsupported',
};

export function projectStatusLabel(value: string): string {
  const key = statusMessages[value];
  return Object.hasOwn(statusMessages, value) && key ? t(key) : value;
}

export function projectSearchNotice(value: string): string {
  switch (value) {
    case 'Semantic search unavailable; using text search.':
      return t('Semantic search unavailable; using text search.');
    case 'Some sources are awaiting indexing.':
      return t('Some sources are awaiting indexing.');
    default:
      return value;
  }
}
