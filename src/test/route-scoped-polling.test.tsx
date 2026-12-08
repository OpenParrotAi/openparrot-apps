import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../auth/AuthContext';
import { ChatsPage } from '../pages/ChatsPage';
import { TasksPage } from '../pages/TasksPage';
import { WorkflowsPage } from '../pages/WorkflowsPage';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { theme } from '../theme';
import type { WorkflowTemplate } from '../types';

function renderPage(page: (isActive: boolean) => React.ReactNode, isActive = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const frame = (active: boolean) => (
    <MemoryRouter>
      <MantineProvider theme={theme} defaultColorScheme="dark">
        <Notifications />
        <QueryClientProvider client={client}>
          <AuthProvider>{page(active)}</AuthProvider>
        </QueryClientProvider>
      </MantineProvider>
    </MemoryRouter>
  );
  const view = render(frame(isActive));
  return { ...view, client, setActive: (active: boolean) => view.rerender(frame(active)) };
}

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  installApi(tauriApi);
});

describe('route-scoped polling', () => {
  it('pauses chat message polling off-route, preserves the draft, and refreshes on return', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const getChatMessages = vi.fn(async () => []);
    installApi(createMockApi({
      listAgents: async () => [{ agentId: 'alice', displayName: 'Alice', kind: 'UserAgent' }],
      listSkills: async () => [],
      getChatMessages,
      usageLimit: async () => ({ blocked: false }),
      fetchMedia: async () => ({}),
    }));
    const view = renderPage((isActive) => <ChatsPage initialAgentId="alice" isActive={isActive} />);

    await screen.findByRole('group', { name: 'Select agent' });
    expect(getChatMessages).not.toHaveBeenCalled();

    view.setActive(true);
    await waitFor(() => expect(getChatMessages).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByPlaceholderText('Message your agent…'), { target: { value: 'Keep this draft' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(getChatMessages).toHaveBeenCalledTimes(2);

    view.setActive(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
    expect(getChatMessages).toHaveBeenCalledTimes(2);
    expect(screen.getByPlaceholderText('Message your agent…')).toHaveValue('Keep this draft');

    view.setActive(true);
    await waitFor(() => expect(getChatMessages).toHaveBeenCalledTimes(3));
    expect(screen.getByPlaceholderText('Message your agent…')).toHaveValue('Keep this draft');
  });

  it('runs task polling only while the Tasks route is active', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const listTasks = vi.fn(async () => ({ tasks: [] }));
    installApi(createMockApi({
      listAgents: async () => [{ agentId: 'alice', displayName: 'Alice', kind: 'UserAgent' }],
      listTasks,
      usageLimit: async () => ({ blocked: false }),
    }));
    const view = renderPage((isActive) => <TasksPage isActive={isActive} />);

    await screen.findByRole('button', { name: 'New task' });
    expect(listTasks).not.toHaveBeenCalled();

    view.setActive(true);
    await waitFor(() => expect(listTasks).toHaveBeenCalledTimes(1));
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(listTasks).toHaveBeenCalledTimes(2);

    view.setActive(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(listTasks).toHaveBeenCalledTimes(2);

    view.setActive(true);
    await waitFor(() => expect(listTasks).toHaveBeenCalledTimes(3));
  });

  it('runs workflow history polling only while the Workflows route is active', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const template: WorkflowTemplate = {
      templateId: 'flow', ownerAgentId: 'owner', name: 'Route history', description: '', finalNodeId: 'node-1',
      nodes: [{ nodeId: 'node-1', targetAgentId: 'worker', task: 'Do work', dependsOn: [] }],
      layout: [{ nodeId: 'node-1', x: 180, y: 180 }],
    };
    const listWorkflowRuns = vi.fn(async () => ({ runs: [] }));
    installApi(createMockApi({
      listAgents: async () => [{ agentId: 'owner', displayName: 'Owner', kind: 'UserAgent' }],
      listWorkflows: async () => [template],
      delegationTargets: async () => [{ agentId: 'worker', displayName: 'Worker' }],
      listWorkflowRuns,
      usageLimit: async () => ({ blocked: false }),
      fetchMedia: async () => ({}),
    }));
    const view = renderPage((isActive) => <WorkflowsPage isActive={isActive} />);

    await screen.findByDisplayValue('Route history');
    expect(listWorkflowRuns).not.toHaveBeenCalled();

    view.setActive(true);
    await waitFor(() => expect(listWorkflowRuns).toHaveBeenCalledTimes(1));
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(listWorkflowRuns).toHaveBeenCalledTimes(2);

    view.setActive(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(listWorkflowRuns).toHaveBeenCalledTimes(2);

    view.setActive(true);
    await waitFor(() => expect(listWorkflowRuns).toHaveBeenCalledTimes(3));
  });
});
