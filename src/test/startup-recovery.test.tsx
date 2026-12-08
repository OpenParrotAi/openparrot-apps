import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { notifications } from '@mantine/notifications';
import { MantineProvider } from '@mantine/core';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { StrictMode } from 'react';
import App from '../App';
import { AuthProvider, useAuth } from '../auth/AuthContext';
import { AppEnvironmentProvider, desktopPreviewEnvironment, mobilePreviewEnvironment } from '../lib/environment';
import { AppStatusProvider, useAppStatus } from '../lib/appStatus';
import { createMockApi, mockSession } from '../lib/mockApi';
import { api, installApi, tauriApi } from '../lib/ipc';
import { queryClient } from '../lib/query';
import { backendConnection } from '../lib/backendConnection';
import type { SessionSummary } from '../types';

const loggedOut: SessionSummary = { authenticated: false, initializing: false, loginHint: {}, storage: mockSession.storage, legacyImportSupported: false };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function authProbe() {
  return <MantineProvider><AuthProvider><AuthProbe /></AuthProvider></MantineProvider>;
}
function AuthProbe() {
  const { session, loading, initializationError, retryInitialization, signIn, signOut } = useAuth();
  return <>
    <output aria-label="session">{loading ? 'loading' : session?.authenticated ? session.email : 'signed out'}</output>
    {initializationError && <div role="alert">{initializationError}<button onClick={retryInitialization}>Retry</button></div>}
    <button onClick={() => void signIn('https://new.example.test', 'new@example.test', 'password')}>Login</button>
    <button onClick={() => void signOut()}>Logout</button>
    <button onClick={() => void api.listAgents().catch(() => undefined)}>Expire</button>
    {session?.warning && <div role="alert">{session.warning}</div>}
  </>;
}
function renderApp() {
  return render(<StrictMode><MemoryRouter><MantineProvider><QueryClientProvider client={queryClient}>
    <AuthProvider><AppStatusProvider><AppEnvironmentProvider><App /></AppEnvironmentProvider></AppStatusProvider></AuthProvider>
  </QueryClientProvider></MantineProvider></MemoryRouter></StrictMode>);
}
afterEach(() => {
  cleanup(); queryClient.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); installApi(tauriApi); backendConnection.select('test-reset');
});

describe('startup recovery', () => {
  it('discards failed initialization promises and retries successfully', async () => {
    const initialize = vi.fn().mockRejectedValueOnce(new Error('IPC unavailable')).mockResolvedValueOnce(loggedOut);
    installApi(createMockApi({ initializeSession: initialize }));
    render(<StrictMode>{authProbe()}</StrictMode>);
    expect(await screen.findByRole('alert')).toHaveTextContent('session could not be initialized');
    expect(initialize).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByLabelText('session')).toHaveTextContent('signed out'));
    expect(initialize).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([desktopPreviewEnvironment, mobilePreviewEnvironment])('retries a native startup failure on $surface without a preview fallback', async (environment) => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    const native = vi.fn().mockRejectedValueOnce(new Error('native failure')).mockRejectedValueOnce(new Error('native failure')).mockResolvedValue(environment);
    installApi(createMockApi({ appEnvironment: native, initializeSession: async () => loggedOut }));
    renderApp();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not start OpenParrotAI');
    expect(screen.queryByText('Welcome back')).not.toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Try again' });
    retry.focus();
    expect(retry).toHaveFocus();
    fireEvent.click(retry);
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    await waitFor(() => expect(document.body).toHaveAttribute('data-app-surface', environment.surface));
  });

  it('ignores initialization that finishes after login', async () => {
    const initial = deferred<SessionSummary>();
    installApi(createMockApi({ initializeSession: () => initial.promise, login: async () => ({ ...mockSession, email: 'new@example.test' }) }));
    render(authProbe());
    fireEvent.click(screen.getByRole('button', { name: 'Login' }));
    await waitFor(() => expect(screen.getByLabelText('session')).toHaveTextContent('new@example.test'));
    await act(async () => initial.resolve({ ...mockSession, email: 'old@example.test' }));
    expect(screen.getByLabelText('session')).toHaveTextContent('new@example.test');
  });

  it('clears private data immediately and ignores logout completion after a new login', async () => {
    const clearNotices = vi.spyOn(notifications, 'clean');
    const logout = deferred<SessionSummary>();
    installApi(createMockApi({ initializeSession: async () => mockSession, logout: () => logout.promise, login: async () => ({ ...mockSession, email: 'new@example.test' }) }));
    render(authProbe());
    await waitFor(() => expect(screen.getByLabelText('session')).toHaveTextContent(mockSession.email!));
    queryClient.setQueryData(['private'], 'private');
    fireEvent.click(screen.getByRole('button', { name: 'Logout' }));
    expect(screen.getByLabelText('session')).toHaveTextContent('signed out');
    expect(queryClient.getQueryData(['private'])).toBeUndefined();
    expect(clearNotices).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Login' }));
    await waitFor(() => expect(screen.getByLabelText('session')).toHaveTextContent('new@example.test'));
    await act(async () => logout.resolve(loggedOut));
    expect(screen.getByLabelText('session')).toHaveTextContent('new@example.test');
  });

  it('ignores a late expiry-summary response after login', async () => {
    const summary = deferred<SessionSummary>();
    installApi(createMockApi({ initializeSession: async () => mockSession, sessionSummary: () => summary.promise,
      listAgents: async () => { throw { code: 'session_expired', message: 'Expired' }; },
      login: async () => ({ ...mockSession, email: 'new@example.test' }),
    }));
    render(authProbe());
    await waitFor(() => expect(screen.getByLabelText('session')).toHaveTextContent(mockSession.email!));
    fireEvent.click(screen.getByRole('button', { name: 'Expire' }));
    await waitFor(() => expect(screen.getByLabelText('session')).toHaveTextContent('signed out'));
    fireEvent.click(screen.getByRole('button', { name: 'Login' }));
    await waitFor(() => expect(screen.getByLabelText('session')).toHaveTextContent('new@example.test'));
    await act(async () => summary.resolve(loggedOut));
    expect(screen.getByLabelText('session')).toHaveTextContent('new@example.test');
  });
});

function StatusProbe() {
  const status = useAppStatus();
  return <><output aria-label="compatibility">{status.compatibility.state}</output><output aria-label="updates">{status.update?.state}</output>
    <button onClick={() => void status.checkCompatibility()}>Retry compatibility</button><button onClick={() => void status.checkForUpdates()}>Retry updates</button></>;
}
it('handles rejected background IPC calls and lets both checks recover', async () => {
  const compatibility = vi.fn().mockRejectedValueOnce(new Error('IPC unavailable')).mockResolvedValue({ state: 'compatible', appVersion: '0.9.0' });
  const updates = vi.fn().mockRejectedValueOnce(new Error('IPC unavailable')).mockResolvedValue({ state: 'upToDate', currentVersion: '0.9.0', downloads: [], compatibilityConfirmed: false, fromCache: false });
  installApi(createMockApi({ initializeSession: async () => loggedOut, compatibilityStatus: compatibility, checkForUpdates: updates }));
  render(<AuthProvider><AppStatusProvider><StatusProbe /></AppStatusProvider></AuthProvider>);
  await waitFor(() => expect(screen.getByLabelText('compatibility')).toHaveTextContent('unavailable'));
  expect(screen.getByLabelText('updates')).toHaveTextContent('error');
  fireEvent.click(screen.getByRole('button', { name: 'Retry compatibility' }));
  fireEvent.click(screen.getByRole('button', { name: 'Retry updates' }));
  await waitFor(() => expect(screen.getByLabelText('compatibility')).toHaveTextContent('compatible'));
  expect(screen.getByLabelText('updates')).toHaveTextContent('upToDate');
});

it('keeps a confirmed incompatibility blocked when the next check fails', async () => {
  installApi(createMockApi({ initializeSession: async () => loggedOut,
    compatibilityStatus: async () => ({ state: 'incompatible', appVersion: '0.9.0', baseUrl: 'https://old.example.test', message: 'Update required.' }),
    checkClientCompatibility: async () => { throw new Error('IPC unavailable'); },
  }));
  render(<AuthProvider><AppStatusProvider><StatusProbe /></AppStatusProvider></AuthProvider>);
  await waitFor(() => expect(screen.getByLabelText('compatibility')).toHaveTextContent('incompatible'));
  fireEvent.click(screen.getByRole('button', { name: 'Retry compatibility' }));
  await act(async () => {});
  expect(screen.getByLabelText('compatibility')).toHaveTextContent('incompatible');
});

it('shows failed saved-session removal on the login screen and allows another attempt', async () => {
  const logout = vi.fn().mockRejectedValueOnce(new Error('IPC unavailable')).mockResolvedValueOnce(loggedOut);
  installApi(createMockApi({ initializeSession: async () => ({ ...loggedOut, warning: 'Signed out. Saved credentials could not be cleared.' }), logout }));
  renderApp();
  fireEvent.click(await screen.findByRole('button', { name: 'Retry sign out' }));
  expect(await screen.findByText(/Saved-session removal could not be confirmed/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry sign out' }));
  await waitFor(() => expect(logout).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText(/Saved-session removal could not be confirmed/)).not.toBeInTheDocument());
});
