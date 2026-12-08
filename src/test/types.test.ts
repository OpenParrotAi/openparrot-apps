import { describe, expect, it } from 'vitest';
import { asList, errorOf, idOf, labelOf } from '../types';

describe('Connect response compatibility', () => {
  it('extracts direct and wrapped collections', () => {
    expect(asList([{ id: 'a' }])).toHaveLength(1);
    expect(asList({ Items: [], items: [{ id: 'b' }] }, 'items')).toEqual([{ id: 'b' }]);
  });
  it('supports legacy identity and label aliases', () => {
    expect(idOf({ agentId: 'agent-1' }, 'agentId', 'id')).toBe('agent-1');
    expect(labelOf({ displayName: 'Researcher' })).toBe('Researcher');
  });
  it('normalizes unknown errors without leaking object internals', () => {
    expect(errorOf(new Error('Internal SQL details'))).toEqual({ code: 'unexpected_error', message: 'Something went wrong. Please try again.' });
    expect(errorOf({ code: 'network_error', message: 'Offline' })).toEqual({ code: 'network_error', message: 'The OpenParrot service could not be reached.' });
  });
});
