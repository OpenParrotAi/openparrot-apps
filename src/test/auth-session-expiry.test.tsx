import { getLocalization, setLocalization } from '../localization/store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from '../auth/AuthContext';
import { LoginPage } from '../auth/LoginPage';
import { api, installApi, tauriApi } from '../lib/ipc';
import { createMockApi, mockSession } from '../lib/mockApi';
import { queryClient } from '../lib/query';
import { theme } from '../theme';
import type { SessionSummary } from '../types';

const expiredSummary: SessionSummary = {
  authenticated: false,
  initializing: false,
  storage: { kind: 'nativeVault', persistent: true },
  loginHint: { baseUrl: 'https://remembered.openparrot.test', email: 'remembered@example.test' },
  legacyImportSupported: false,
};

function LocationProbe() {
  const location = useLocation();
  return <output aria-label="location">{location.pathname}</output>;
}

function AuthGate() {
  const { session, signOut } = useAuth();
  if (!session?.authenticated) return <LoginPage />;
  return <><button onClick={() => void api.listAgents().catch(() => undefined)}>Load protected data</button><button onClick={() => void signOut()}>Test sign out</button></>;
}

function renderAuth(client: QueryClient = queryClient) {
  return render(
    <MemoryRouter initialEntries={['/tasks']}>
      <MantineProvider theme={theme} defaultColorScheme="dark">
        <QueryClientProvider client={client}>
          <AuthProvider><AuthGate /><LocationProbe /></AuthProvider>
        </QueryClientProvider>
      </MantineProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  setLocalization({ ...getLocalization(), language: 'en' });
  installApi(tauriApi);
  queryClient.clear();
});

describe('expired session recovery', () => {
  it.each(['session_expired', 'not_authenticated'])('returns to login for %s failures and clears authenticated cache', async (code) => {
    installApi(createMockApi({
      initializeSession: async () => mockSession,
      sessionSummary: async () => expiredSummary,
      listAgents: async () => { throw { code, message: 'Session expired.', status: 401 }; },
    }));
    const client = queryClient;
    client.setQueryData(['private'], { secret: true });
    renderAuth(client);

    fireEvent.click(await screen.findByRole('button', { name: 'Load protected data' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Your session expired. Please sign in again.');
    expect(screen.getByLabelText(/Service URL/)).toHaveValue('https://remembered.openparrot.test');
    expect(screen.getByLabelText(/Email/)).toHaveValue('remembered@example.test');
    expect(screen.getByLabelText('location')).toHaveTextContent('/tasks');
    expect(client.getQueryData(['private'])).toBeUndefined();

    fireEvent.change(screen.getByLabelText(/Password/), { target: { value: 'password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('button', { name: 'Load protected data' })).toBeInTheDocument();
    expect(screen.queryByText('Session expired')).not.toBeInTheDocument();
  });

  it('keeps the authenticated UI for transient network failures', async () => {
    installApi(createMockApi({
      initializeSession: async () => mockSession,
      listAgents: async () => { throw { code: 'session_refresh_unreachable', message: 'Server unavailable.' }; },
    }));
    const client = queryClient;
    client.setQueryData(['private'], { retained: true });
    renderAuth(client);

    fireEvent.click(await screen.findByRole('button', { name: 'Load protected data' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Load protected data' })).toBeInTheDocument());
    expect(screen.queryByText('Session expired')).not.toBeInTheDocument();
    expect(client.getQueryData(['private'])).toEqual({ retained: true });
  });
  it('keeps sign-out recovery actionable in German and after switching language', async () => {
    setLocalization({ ...getLocalization(), language: 'de' });
    const logout = vi.fn().mockRejectedValueOnce(new Error('vault unavailable')).mockResolvedValue(expiredSummary);
    installApi(createMockApi({ initializeSession: async () => mockSession, logout }));
    renderAuth();
    fireEvent.click(await screen.findByRole('button', { name: 'Test sign out' }));
    expect(await screen.findByRole('button', { name: 'Abmeldung erneut versuchen' })).toBeInTheDocument();
    act(() => setLocalization({ ...getLocalization(), language: 'en' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Retry sign out' }));
    await waitFor(() => expect(logout).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText(/Saved-session removal could not be confirmed/)).not.toBeInTheDocument());
  });

});
