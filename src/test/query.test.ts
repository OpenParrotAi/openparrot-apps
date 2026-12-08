import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { invalidateAgentDependentQueries, queryKeys } from '../lib/query';

describe('agent-dependent query invalidation', () => {
  it('invalidates every agent-derived cache without touching unrelated page data', async () => {
    const client = new QueryClient();
    const invalidateQueries = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);

    await invalidateAgentDependentQueries(client, 'agent-1');

    expect(invalidateQueries.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      queryKeys.agents,
      queryKeys.adminAgents,
      queryKeys.invocationCatalog(),
      queryKeys.delegationTargets(),
      queryKeys.adminAgentRuntime('agent-1'),
    ]);
    expect(invalidateQueries).not.toHaveBeenCalledWith({ queryKey: queryKeys.messages('agent-1') });
    expect(invalidateQueries).not.toHaveBeenCalledWith({ queryKey: queryKeys.tasks('user-1') });
    expect(invalidateQueries).not.toHaveBeenCalledWith({ queryKey: queryKeys.jobs('user-1') });
    expect(invalidateQueries).not.toHaveBeenCalledWith({ queryKey: ['admin', 'statistics'] });
  });
});
