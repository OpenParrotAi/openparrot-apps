import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AgentAvatar } from '../components/AgentAvatar';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { theme } from '../theme';

afterEach(() => {
  cleanup();
  installApi(tauriApi);
});

describe('AgentAvatar', () => {
  it('encodes agent IDs, falls back to initials, and refetches when the avatar version changes', async () => {
    const fetchMedia = vi.fn(async () => ({}));
    installApi(createMockApi({ fetchMedia }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = (version: string) => <MantineProvider theme={theme}><QueryClientProvider client={client}><AgentAvatar agent={{ agentId: 'agent/one', displayName: 'Alice', avatarUpdatedAt: version }} /></QueryClientProvider></MantineProvider>;
    const rendered = render(view('v1'));
    await waitFor(() => expect(fetchMedia).toHaveBeenCalledWith('/api/agents/agent%2Fone/avatar', 'agent/one-avatar'));
    expect(rendered.getByTitle('Alice avatar')).toHaveTextContent('A');
    rendered.rerender(view('v2'));
    await waitFor(() => expect(fetchMedia).toHaveBeenCalledTimes(2));
  });
});
