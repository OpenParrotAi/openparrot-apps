import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AdminRouter } from '../admin/AdminRouter';
import { OperationsPage } from '../admin/OperationsPage';
import { UsersPage } from '../admin/UsersPage';
import { AdminErrorBoundary } from '../admin/AdminPage';
import { ConfirmationProvider } from '../components/ConfirmationProvider';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { theme } from '../theme';
import type { Agent } from '../types';

function renderAdmin(node: React.ReactNode, route = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const result = render(<MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><MemoryRouter initialEntries={[route]}>{node}</MemoryRouter></QueryClientProvider></MantineProvider>);
  return { ...result, client };
}

afterEach(() => { cleanup(); installApi(tauriApi); });

describe('administrator pages', () => {
  it.each(['/tools', '/tools/web_search_custom', '/tools/new', '/tools/external',
    '/tools/external/install', '/tools/external/web_search_custom',
    '/tools/external/web_search_custom/settings', '/tools/signers'])('redirects %s to built-ins without requesting native tool data', async (route) => {
    const admin = vi.fn(async () => ({}));
    const uploadToolPackage = vi.fn();
    installApi(createMockApi({ admin, uploadToolPackage, adminListTools: async () => [{
      name: 'clock', source: 'builtin', definition: { executionKind: 'builtin', description: 'Current time' },
    }] }));
    renderAdmin(<ConfirmationProvider><AdminRouter /></ConfirmationProvider>, route);
    expect(await screen.findByText('clock')).toBeInTheDocument();
    expect(screen.queryByLabelText('Signed ZIP package')).not.toBeInTheDocument();
    expect(admin).not.toHaveBeenCalled();
    expect(uploadToolPackage).not.toHaveBeenCalled();
  });


  it('renders built-in tool details without mutation actions', async () => {
    installApi(createMockApi({ admin: async (request) => request.operation === 'getTool' ? {
      name: 'file_read', source: 'builtin', definition: { name: 'file_read', description: 'Read a file', executionKind: 'builtin' },
    } : {} }));
    renderAdmin(<ConfirmationProvider><AdminRouter /></ConfirmationProvider>, '/tools/internal/file_read');
    expect(await screen.findByText('Read a file')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to tools' })).toHaveAttribute('href', '/tools/internal');
    expect(screen.queryByRole('button', { name: 'Delete tool' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
  });





  it('normalizes PascalCase agent ids and renders Operations without crashing', async () => {
    installApi(createMockApi({
      adminListAgents: async () => [{ AgentId: 'agent-1', DisplayName: 'Conrad', Provider: 'OpenRouter', Model: 'gpt-5.6' }],
      adminGetAgentRuntime: async () => ({ State: 'Idle' }),
      adminListAgentRuns: async () => [{ runId: 'run-1', agentId: 'agent-1', RunId: 'run-1', AgentId: 'agent-1', Status: 'Completed', Channel: 'App', CreatedAt: '2026-08-08T10:00:00Z' }],
      adminGetRun: async () => ({ runId: 'run-1', agentId: 'agent-1', status: 'Completed' }),
      adminGetRunSteps: async () => [{ stepId: 'step-1', stepOrder: 1, stepType: 'ModelRequest', status: 'Succeeded', input: '{}' }],
      adminListDeadLetters: async () => [],
      fetchMedia: async () => ({ mediaType: 'image/png', base64Data: 'aW1hZ2U=', sizeBytes: 5 }),
    }));
    renderAdmin(<OperationsPage />, '/operations?agentId=agent-1');
    expect(await screen.findByRole('heading', { name: 'Operations' })).toBeInTheDocument();
    expect((await screen.findAllByText('Conrad')).length).toBeGreaterThan(0);
    expect(await screen.findByText('Run run-1')).toBeInTheDocument();
    expect(screen.getByText('1. ModelRequest')).toBeInTheDocument();
    expect(screen.queryByText('ADMIN AREA')).not.toBeInTheDocument();
  });

  it('renders the Users table and opens all three management surfaces', async () => {
    installApi(createMockApi({
      adminListUsers: async () => [{ userId: 'user-1', email: 'jens@example.com', displayName: 'Jens', role: 'User', disabled: false, createdAt: '2026-08-01T10:00:00Z' }],
      adminListAgents: async () => [{ agentId: 'agent-1', displayName: 'Conrad', description: 'Main user agent', kind: 'UserAgent' }],
      adminListTelegramChannels: async () => [], adminListEmailAccounts: async () => [],
      adminGetUserAssignments: async () => ({ userId: 'user-1', agentIds: ['agent-1'] }),
      adminGetUserUsage: async () => ({ kind: 'Unlimited', state: 'Unlimited', totalTokens: 0, estimatedCost: 0 }),
      adminListUserVaults: async () => [],
      adminGetUserAgentMemory: async () => ({ memory: '# Remember the user' }),
      adminFetchUserAvatar: async () => ({ mediaType: 'image/png', base64Data: '', sizeBytes: 0 }),
    }));
    renderAdmin(<UsersPage />);
    expect(await screen.findByRole('heading', { name: 'Users' })).toBeInTheDocument();
    expect(screen.getByText('jens@example.com')).toBeInTheDocument();
    expect(await screen.findByText('AG 1')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Change avatar for jens@example.com'));
    expect(await screen.findByText('Animated images are saved as a still image of the first frame.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('dialog').querySelector('.mantine-Modal-close') as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());


    fireEvent.click(screen.getByLabelText('Manage agents for jens@example.com'));
    expect(await screen.findByText('Manage agents for Jens')).toBeInTheDocument();
    expect(await screen.findByText('Available agents')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit memory for Conrad' }));
    const memory = await screen.findByRole('dialog', { name: 'Memory: Jens ↔ Conrad' });
    expect(await within(memory).findByRole('radio', { name: 'Document' })).toBeChecked();
    expect(await within(memory).findByRole('textbox', { name: 'User agent memory Markdown editor' }, { timeout: 5000 })).toHaveTextContent('Remember the user');
    fireEvent.click(memory.querySelector('.mantine-Modal-close') as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Memory: Jens ↔ Conrad' })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('dialog').querySelector('.mantine-Modal-close') as HTMLElement);
    await waitFor(() => expect(screen.queryByText('Manage agents for Jens')).not.toBeInTheDocument());

    fireEvent.click(screen.getByLabelText('Personal Vault settings for jens@example.com'));
    expect(await screen.findByText('Personal Vault settings for Jens')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('dialog').querySelector('.mantine-Modal-close') as HTMLElement);
    await waitFor(() => expect(screen.queryByText('Personal Vault settings for Jens')).not.toBeInTheDocument());

    fireEvent.click(screen.getByLabelText('Manage channels for jens@example.com'));
    expect(await screen.findByText('Manage channels for Jens')).toBeInTheDocument();
    expect(screen.getByText('No Telegram channels assigned to this user.')).toBeInTheDocument();
  });

  it('refreshes user assignment choices when agent kinds change in both directions', async () => {
    let currentAgents: Agent[] = [
      { agentId: 'agent-1', displayName: 'Conrad', kind: 'UserAgent' },
      { agentId: 'agent-2', displayName: 'Operations', kind: 'BackofficeAgent' },
    ];
    installApi(createMockApi({
      adminListUsers: async () => [{ userId: 'user-1', email: 'jens@example.com', displayName: 'Jens', role: 'User', disabled: false }],
      adminListAgents: async () => currentAgents,
      adminListTelegramChannels: async () => [],
      adminListEmailAccounts: async () => [],
      adminGetUserAssignments: async () => ({ userId: 'user-1', agentIds: ['agent-1', 'agent-2'] }),
      adminGetUserUsage: async () => ({ kind: 'Unlimited', state: 'Unlimited' }),
      adminFetchUserAvatar: async () => ({ mediaType: 'image/png', base64Data: '', sizeBytes: 0 }),
    }));
    const { client } = renderAdmin(<UsersPage />);
    expect(await screen.findByText('AG 1')).toBeInTheDocument();

    currentAgents = [
      { agentId: 'agent-1', displayName: 'Conrad', kind: 'BackofficeAgent' },
      { agentId: 'agent-2', displayName: 'Operations', kind: 'UserAgent' },
    ];
    await client.invalidateQueries({ queryKey: queryKeys.adminAgents });
    fireEvent.click(screen.getByLabelText('Manage agents for jens@example.com'));

    const dialog = await screen.findByRole('dialog', { name: 'Manage agents for Jens' });
    expect(dialog).toHaveTextContent('Operations');
    expect(dialog).not.toHaveTextContent('Conrad');
  });

  it.each(['pending', 'dead-letter'])('shows account deletion status and confirms the %s admin action', async (status) => {
    const adminDeleteUser = vi.fn(async () => ({}));
    installApi(createMockApi({
      adminListUsers: async () => [{ userId: 'delete-user', email: 'delete@example.test', displayName: 'Delete User', role: 'User', disabled: true,
        erasure: { jobId: 'job', status, automaticStartAt: '2026-10-24T12:00:00Z', requestedAt: '2026-10-10T12:00:00Z', startedAt: null,
          deadlineAt: '2026-10-25T12:00:00Z', completedAt: null, attemptCount: 0, nextAttemptAt: null, slaBreached: false, lastErrorCode: status === 'dead-letter' ? 'failed' : null } }],
      adminListAgents: async () => [], adminListTelegramChannels: async () => [], adminListEmailAccounts: async () => [],
      adminGetUserAssignments: async () => ({ userId: 'delete-user', agentIds: [] }), adminFetchUserAvatar: async () => ({ mediaType: 'image/png', base64Data: '', sizeBytes: 0 }),
      adminDeleteUser,
    }));
    renderAdmin(<ConfirmationProvider><UsersPage /></ConfirmationProvider>);
    expect(await screen.findByText(status === 'pending' ? 'Waiting for data deletion' : 'Data deletion failed')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Enabled for delete@example.test' })).toBeDisabled();
    if (status === 'pending') expect(screen.getByText(/Data deletion starts automatically at/)).toBeInTheDocument();
    else expect(screen.getByText('Data deletion needs administrator attention.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: status === 'pending' ? 'Start data deletion now' : 'Retry data deletion' }));
    const dialog = await screen.findByRole('dialog', { name: 'Data deletion' });
    expect(adminDeleteUser).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(adminDeleteUser).toHaveBeenCalledWith('delete-user'));
  });

  it('contains administrator render errors inside the content boundary', async () => {
    const Broken = () => { throw new Error('raw internal failure'); };
    renderAdmin(<AdminErrorBoundary><Broken /></AdminErrorBoundary>);
    expect(await screen.findByText('Couldn’t open this administrator page')).toBeInTheDocument();
    expect(screen.queryByText('raw internal failure')).not.toBeInTheDocument();
  });
});
