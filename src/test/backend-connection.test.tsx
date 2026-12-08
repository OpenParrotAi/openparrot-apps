import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { Shell } from '../Shell';
import { MobileShell } from '../mobile/MobileShell';
import { ConfirmationProvider } from '../components/ConfirmationProvider';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Button, MantineProvider, TextInput } from '@mantine/core';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { backendConnection, backendWritesBlocked } from '../lib/backendConnection';
import { BackendConnectionProvider, checkBackendNow, retainCachedBackendData } from '../lib/BackendConnectionProvider';
import { BackendConnectionNotice } from '../components/BackendConnectionNotice';
import { BackendAction } from '../components/BackendAction';
import { useDraftHydration } from '../lib/useDraftHydration';
import { api, installApi, tauriApi } from '../lib/ipc';
import { createMockApi } from '../lib/mockApi';
import { queryClient } from '../lib/query';
import type { BackendConnectionStatus } from '../types';

const auth = vi.hoisted(() => ({ session: { baseUrl: 'https://one.example', authenticated: true, userId: 'user-1', loginHint: {} }, loading: false }));
vi.mock('../auth/AuthContext', () => ({ useAuth: () => auth }));
const networkError = { code: 'network_error', message: 'The OpenParrot service could not be reached.' };
const reachable = () => backendConnection.probe({ state: 'reachable' }, backendConnection.begin());
let clients: QueryClient[] = [];

beforeEach(() => {
  installApi(createMockApi());
  auth.session.baseUrl = 'https://one.example';
  auth.session.userId = 'user-1';
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});
afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear()); clients = [];
  queryClient.clear();
  installApi(tauriApi);
  onlineManager.setOnline(true);
  vi.useRealTimers();
});

function renderConnection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false, networkMode: 'always' } } });
  clients.push(client);
  const tree = <MantineProvider><QueryClientProvider client={client}><BackendConnectionProvider><BackendConnectionNotice /><BackendAction><Button>Send</Button></BackendAction><TextInput aria-label="Draft" /></BackendConnectionProvider></QueryClientProvider></MantineProvider>;
  return { ...render(tree), client, tree };
}
async function flush() { await act(async () => { await Promise.resolve(); }); }

describe('backend request boundary', () => {
  it('ignores local and update failures and keeps authentication errors separate', async () => {
    installApi(createMockApi({
      getAgentOrder: async () => { throw networkError; },
      checkForUpdates: async () => { throw networkError; },
      listAgents: async () => { throw { code: 'forbidden', message: 'Forbidden', status: 403 }; },
    }));
    reachable();
    await api.getAgentOrder().catch(() => undefined);
    await api.checkForUpdates().catch(() => undefined);
    await api.listAgents().catch(() => undefined);
    expect(backendConnection.getSnapshot().state).toBe('reachable');
  });

  it('blocks remote changes without queuing, while local writes still work', async () => {
    const send = vi.fn(); const localSave = vi.fn();
    installApi(createMockApi({ sendChatMessage: send, saveAgentOrder: localSave }));
    backendConnection.probe({ state: 'unreachable' }, backendConnection.begin());
    onlineManager.setOnline(false);
    const mutation = queryClient.getMutationCache().build(queryClient, { mutationFn: () => api.sendChatMessage({ agentId: 'a', message: 'hello', attachments: [] }) });
    await expect(mutation.execute(undefined)).rejects.toMatchObject({ code: 'backend_unavailable' });
    await api.saveAgentOrder(['a']);
    reachable(); onlineManager.setOnline(true);
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
    expect(localSave).toHaveBeenCalledOnce();
    expect(mutation.state.isPaused).toBe(false);
  });

  it('marks a failed mutation as unconfirmed, never retries it, and retains functional failures after a health success', async () => {
    const send = vi.fn(async () => { throw networkError; });
    installApi(createMockApi({ sendChatMessage: send, getChatMessages: async () => [] }));
    reachable();
    await expect(api.sendChatMessage({ agentId: 'a', message: 'hello', attachments: [] })).rejects.toMatchObject({ code: 'outcome_unknown' });
    expect(backendConnection.getSnapshot().state).toBe('unreachable');
    reachable();
    expect(backendConnection.getSnapshot().state).toBe('degraded');
    await api.listAgents();
    expect(backendConnection.getSnapshot().state).toBe('degraded');
    await api.getChatMessages('a');
    expect(backendConnection.getSnapshot().state).toBe('reachable');
    expect(send).toHaveBeenCalledOnce();
  });

  it('does not clear a failed read when another read in the same feature succeeds', async () => {
    let failed = true;
    installApi(createMockApi({ getChatMessages: async () => { if (failed) throw { code: 'server_error', status: 503 }; return []; } }));
    reachable();
    await api.getChatMessages('a').catch(() => undefined);
    reachable();
    await api.getChatActivity('a', 'chat');
    expect(backendConnection.getSnapshot().state).toBe('degraded');
    failed = false;
    await api.getChatMessages('a');
    expect(backendConnection.getSnapshot().state).toBe('reachable');
  });

  it('ignores late results and late authentication errors after switching accounts', async () => {
    let reject!: (error: unknown) => void;
    installApi(createMockApi({ listAgents: () => new Promise((_resolve, fail) => { reject = fail; }) }));
    backendConnection.select('one', 'https://one.example');
    const pending = api.listAgents();
    backendConnection.select('two', 'https://two.example'); reachable();
    reject({ code: 'session_expired', status: 401 });
    await expect(pending).rejects.toMatchObject({ code: 'stale_session' });
    expect(backendConnection.getSnapshot().state).toBe('reachable');
  });

  it('recovers a failed project provisioning only after sources of that project load successfully', async () => {
    const provision = vi.fn(async () => { throw { code: 'server_error', status: 500 }; });
    installApi(createMockApi({
      provisionProject: provision,
      listProjectSources: async () => [],
      projectIndex: async () => ({ state: 'unavailable', documents: 0, sections: 0 }),
    }));
    reachable();
    await expect(api.provisionProject('one')).rejects.toMatchObject({ code: 'outcome_unknown' });
    reachable();
    await api.listProjects();
    await api.projectIndex('one');
    await api.listProjectSources('two');
    expect(backendConnection.getSnapshot().state).toBe('degraded');
    await api.listProjectSources('one');
    expect(backendConnection.getSnapshot().state).toBe('reachable');
    expect(provision).toHaveBeenCalledOnce();
  });

  it('keeps a failed project source read until that exact read recovers', async () => {
    const sources = vi.fn().mockRejectedValueOnce({ code: 'server_error', status: 500 }).mockResolvedValue([]);
    installApi(createMockApi({ listProjectSources: sources, projectIndex: async () => ({ state: 'unavailable', documents: 0, sections: 0 }) }));
    reachable();
    await expect(api.listProjectSources('one')).rejects.toMatchObject({ status: 500 });
    reachable();
    await api.projectIndex('one');
    await api.listProjectSources('two');
    expect(backendConnection.getSnapshot().state).toBe('degraded');
    await api.listProjectSources('one');
    expect(backendConnection.getSnapshot().state).toBe('reachable');
  });
});

describe('automatic recovery', () => {
  it('checks at startup, uses 5/10/20/30 second backoff and preserves editable inputs', async () => {
    vi.useFakeTimers();
    const probe = vi.fn(async (): Promise<BackendConnectionStatus> => ({ state: 'unreachable' }));
    installApi(createMockApi({ checkBackendConnection: probe }));
    renderConnection(); await flush();
    expect(screen.getByRole('status')).toHaveTextContent('Backend unavailable');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Draft'), { target: { value: 'Keep this' } });
    for (const delay of [5000, 10000, 20000, 30000]) {
      const count = probe.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(delay - 1); });
      expect(probe).toHaveBeenCalledTimes(count);
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(probe).toHaveBeenCalledTimes(count + 1);
    }
    probe.mockResolvedValue({ state: 'reachable' });
    await act(async () => { await checkBackendNow(); });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    expect(screen.getByLabelText('Draft')).toHaveValue('Keep this');
  });

  it('deduplicates checks, pauses in the background and verifies network event hints', async () => {
    vi.useFakeTimers();
    let resolve!: (status: BackendConnectionStatus) => void;
    const probe = vi.fn(() => new Promise<BackendConnectionStatus>((done) => { resolve = done; }));
    installApi(createMockApi({ checkBackendConnection: probe }));
    renderConnection(); await flush();
    act(() => { window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('offline')); });
    expect(probe).toHaveBeenCalledOnce();
    await act(async () => { resolve({ state: 'reachable' }); });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    await act(async () => { await vi.advanceTimersByTimeAsync(90_000); });
    expect(probe).toHaveBeenCalledOnce();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(probe).toHaveBeenCalledTimes(2);
    await act(async () => { resolve({ state: 'unreachable' }); });
    act(() => window.dispatchEvent(new Event('online')));
    expect(backendConnection.getSnapshot().state).toBe('unreachable');
    await act(async () => { resolve({ state: 'reachable' }); });
    expect(backendWritesBlocked()).toBe(false);
  });

  it('protects cached data during an outage and resumes normal garbage collection afterwards', async () => {
    vi.useFakeTimers();
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: 10 } } }); clients.push(client);
    client.setQueryData(['messages'], ['loaded content']);
    const release = retainCachedBackendData(client);
    await vi.advanceTimersByTimeAsync(100);
    expect(client.getQueryData(['messages'])).toEqual(['loaded content']);
    release();
    await vi.advanceTimersByTimeAsync(11);
    expect(client.getQueryData(['messages'])).toBeUndefined();
  });
});

it('hydrates an editor once per identity without replacing unsaved text on a server refresh', () => {
  function Editor({ name, server }: { name: string; server: string }) {
    const [draft, setDraft] = useState('');
    useDraftHydration(name, true, () => setDraft(server));
    return <input aria-label="Editor" value={draft} onChange={(event) => setDraft(event.target.value)} />;
  }
  const view = render(<Editor name="one" server="Original" />);
  fireEvent.change(screen.getByLabelText('Editor'), { target: { value: 'Unsaved' } });
  view.rerender(<Editor name="one" server="Changed by someone else" />);
  expect(screen.getByLabelText('Editor')).toHaveValue('Unsaved');
  view.rerender(<Editor name="two" server="Other resource" />);
  expect(screen.getByLabelText('Editor')).toHaveValue('Other resource');
});


it.each([['desktop', Shell], ['mobile', MobileShell]] as const)('keeps the connection notice within the %s layout', async (surface, Layout) => {
  installApi(createMockApi({ checkBackendConnection: async () => ({ state: 'unreachable' }) }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client);
  render(<MemoryRouter><MantineProvider><QueryClientProvider client={client}><ConfirmationProvider><BackendConnectionProvider><Layout /></BackendConnectionProvider></ConfirmationProvider></QueryClientProvider></MantineProvider></MemoryRouter>);
  await flush();
  const shell = screen.getByTestId(`${surface}-shell`);
  expect(shell).toContainElement(screen.getByRole('status'));
  expect(screen.getByRole('status')).toHaveTextContent('Backend unavailable');
});


it('preserves edits made before the first server response and resets hydration after closing an editor', () => {
  function Editor({ name, server }: { name: string; server?: string }) {
    const [draft, setDraft] = useState('');
    useDraftHydration(name, server !== undefined, () => setDraft(server!), [draft]);
    return <input aria-label="Late editor" value={draft} onChange={(event) => setDraft(event.target.value)} />;
  }
  const view = render(<Editor name="one" />);
  fireEvent.change(screen.getByLabelText('Late editor'), { target: { value: 'Typed offline' } });
  view.rerender(<Editor name="one" server="Server value" />);
  expect(screen.getByLabelText('Late editor')).toHaveValue('Typed offline');
  view.rerender(<Editor name="closed" />);
  view.rerender(<Editor name="one" server="Server value" />);
  expect(screen.getByLabelText('Late editor')).toHaveValue('Server value');
});

it('discards a health response from a previous server', async () => {
  let finishOld!: (status: BackendConnectionStatus) => void;
  installApi(createMockApi({ checkBackendConnection: (url) => url === 'https://one.example'
    ? new Promise((resolve) => { finishOld = resolve; })
    : Promise.resolve({ state: 'unreachable' }) }));
  const view = renderConnection(); await flush();
  auth.session.baseUrl = 'https://two.example';
  view.rerender(<MantineProvider><QueryClientProvider client={view.client}><BackendConnectionProvider><BackendConnectionNotice /></BackendConnectionProvider></QueryClientProvider></MantineProvider>);
  await flush();
  await act(async () => { finishOld({ state: 'reachable' }); });
  expect(backendConnection.getSnapshot()).toMatchObject({ baseUrl: 'https://two.example', state: 'unreachable' });
});
