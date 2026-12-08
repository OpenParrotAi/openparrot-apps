import { describe, expect, it } from 'vitest';
import { reconcileOptimisticMessages, type OptimisticChatEntry } from '../lib/chatOptimism';

const entry = (clientId: string, knownServerIds: string[]): OptimisticChatEntry => ({
  clientId,
  agentId: 'alice',
  requestText: 'Repeat this',
  attachments: [],
  timestamp: '2026-08-08T10:00:00Z',
  knownServerIds,
  knownServerCount: knownServerIds.length,
  message: { messageId: clientId, role: 'user', content: 'Repeat this', timestamp: '2026-08-08T10:00:00Z', optimistic: true },
});

describe('optimistic chat reconciliation', () => {
  it('does not reconcile a repeated message against older identical history', () => {
    const pending = entry('local-1', ['old-1']);
    expect(reconcileOptimisticMessages([{ messageId: 'old-1', role: 'user', content: 'Repeat this' }], [pending]).unconfirmed).toEqual([pending]);
  });

  it('reconciles each optimistic message with a distinct new server record', () => {
    const first = entry('local-1', ['old-1']);
    const second = entry('local-2', ['old-1']);
    const result = reconcileOptimisticMessages([
      { messageId: 'old-1', role: 'user', content: 'Repeat this' },
      { messageId: 'new-1', role: 'user', content: 'Repeat this' },
      { messageId: 'new-2', role: 'user', content: 'Repeat this' },
    ], [first, second]);
    expect(result.unconfirmed).toEqual([]);
    expect([...result.confirmedIds]).toEqual(['local-1', 'local-2']);
  });
});
