import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AppearanceProvider } from '../components/AppearanceProvider';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import App from '../App';
import { AuthProvider, useAuth } from '../auth/AuthContext';
import { ConfirmationProvider } from '../components/ConfirmationProvider';
import { createMockApi } from '../lib/mockApi';
import { AppEnvironmentProvider, mobilePreviewEnvironment } from '../lib/environment';
import { getLocalization, setLocalization } from '../localization/store';
import { selectLocalizationAccount } from '../localization/account';
import { installApi, tauriApi, type OpenParrotApi } from '../lib/ipc';
import { queryClient } from '../lib/query';
import { mockSession } from '../lib/mockApi';
import { ProfilePage } from '../pages/ProfilePage';

const nativeNotifications = vi.hoisted(() => ({
  active: vi.fn(),
  removeActive: vi.fn(),
}));

vi.mock('@tauri-apps/plugin-notification', () => nativeNotifications);

const profile = { userId: 'user-1', email: 'user@example.test', displayName: 'user@example.test', role: 'User' };

function renderProfile(overrides: Partial<OpenParrotApi> = {}) {
  installApi(createMockApi({
    getProfile: async () => profile,
    usageLimit: async () => ({ state: 'Unlimited', kind: 'Unlimited', totalTokens: 3_755_178, estimatedCost: 0.370115, remainingTokens: null, periodStartUtc: '2026-08-01T00:00:00Z', periodEndUtc: '2026-09-01T00:00:00Z', nextAutomaticResetUtc: '2026-09-01T00:00:00Z' }),
    fetchMedia: async () => ({ mediaType: 'image/png', base64Data: 'YXZhdGFy', sizeBytes: 6 }),
    ...overrides,
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AppearanceProvider>
      <Notifications />
      <QueryClientProvider client={client}><AuthProvider><ProfilePage /></AuthProvider></QueryClientProvider>
    </AppearanceProvider>,
  );
}

function renderProfileApp(overrides: Partial<OpenParrotApi> = {}) {
  installApi(createMockApi({
    getProfile: async () => profile,
    usageLimit: async () => ({ state: 'Unlimited', kind: 'Unlimited', totalTokens: 3_755_178, estimatedCost: 0.370115, remainingTokens: null, periodStartUtc: '2026-08-01T00:00:00Z', periodEndUtc: '2026-09-01T00:00:00Z', nextAutomaticResetUtc: '2026-09-01T00:00:00Z' }),
    fetchMedia: async () => ({ mediaType: 'image/png', base64Data: 'YXZhdGFy', sizeBytes: 6 }),
    ...overrides,
  }));
  return render(
    <MemoryRouter initialEntries={['/profile']}>
      <AppearanceProvider>
        <Notifications />
        <QueryClientProvider client={queryClient}><ConfirmationProvider><AuthProvider><AppEnvironmentProvider><App /></AppEnvironmentProvider></AuthProvider></ConfirmationProvider></QueryClientProvider>
      </AppearanceProvider>
    </MemoryRouter>,
  );
}

function SignOutProbe() {
  const { signOut } = useAuth();
  return <button onClick={() => void signOut()}>Run sign out</button>;
}

function renderSignOutProbe(overrides: Partial<OpenParrotApi> = {}) {
  installApi(createMockApi(overrides));
  return render(<AuthProvider><SignOutProbe /></AuthProvider>);
}

afterEach(() => {
  cleanup();
  installApi(tauriApi);
  queryClient.clear();
  nativeNotifications.active.mockReset();
  nativeNotifications.removeActive.mockReset();
  localStorage.clear();
  selectLocalizationAccount();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe('ProfilePage', () => {
  it('shows the four desktop profile tiles with combined language and region settings', async () => {
    renderProfile();
    await screen.findByRole('heading', { name: 'user@example.test' });
    expect(screen.getAllByRole('region').map((tile) => tile.getAttribute('aria-label'))).toEqual([
      'Profile', 'AGENT USAGE', 'Appearance', 'Language and region',
    ]);
    const settings = within(screen.getByRole('region', { name: 'Language and region' }));
    expect(settings.getAllByRole('combobox')).toHaveLength(5);
    for (const name of ['Language', 'Date format', 'Number format', 'Time format', 'Time zone']) {
      expect(settings.getByRole('combobox', { name })).toBeInTheDocument();
    }
    expect(settings.getByText(/Preview:/)).toBeInTheDocument();
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    expect(screen.getAllByRole('region').map((tile) => tile.getAttribute('aria-label'))).toEqual([
      'Profil', 'AGENTENNUTZUNG', 'Darstellung', 'Sprache und Region',
    ]);
  });

  it('keeps mobile settings combined and the version tile after the settings', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    renderProfileApp({ appEnvironment: async () => mobilePreviewEnvironment });
    await screen.findByRole('heading', { name: 'user@example.test' });
    await screen.findByText('OpenParrotAI mobile');
    const page = screen.getByRole('region', { name: 'App version' }).closest('.page')!;
    expect(within(page as HTMLElement).getAllByRole('region').map((tile) => tile.getAttribute('aria-label'))).toEqual([
      'Profile', 'AGENT USAGE', 'Appearance', 'Language and region', 'App version',
    ]);
    expect(screen.getByRole('combobox', { name: 'Language' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Time zone' })).toBeInTheDocument();
  });

  it('keeps device appearance available while profile loading is pending', () => {
    renderProfile({ getProfile: () => new Promise(() => undefined) });
    fireEvent.click(screen.getByRole('radio', { name: 'Ocean' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
    expect(localStorage.getItem('openparrot-theme-preset')).toBe('ocean');
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'light');
    expect(screen.getAllByRole('region').map((tile) => tile.getAttribute('aria-label'))).toEqual([
      'Appearance', 'Language and region',
    ]);
    expect(screen.getByRole('combobox', { name: 'Language' })).toBeEnabled();
    expect(screen.getByRole('combobox', { name: 'Date format' })).toBeEnabled();
  });

  it('loads session-backed profile details, avatar, and unlimited consumption', async () => {
    const getProfile = vi.fn(async () => profile);
    renderProfile({ getProfile });

    expect(await screen.findByRole('heading', { name: 'user@example.test' })).toBeInTheDocument();
    expect(await screen.findByAltText('user@example.test avatar')).toBeInTheDocument();
    expect(screen.getByText('AGENT USAGE')).toBeInTheDocument();
    expect(await screen.findByText('3,755,178 tokens · $0.370115')).toBeInTheDocument();
    expect(screen.getByText('Remaining: Unlimited')).toBeInTheDocument();
    expect(screen.queryByText("Couldn’t load this view")).not.toBeInTheDocument();
    expect(getProfile).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Appearance')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Parrot' })).toHaveAttribute('aria-checked', 'true');
  });

  it.each(['desktop', 'mobile'])('shows %s usage progress, remaining allowance and period without reset or partial-cost notices', async (surface) => {
    const usageLimit = async () => ({
      Kind: 1,
      State: 2,
      TotalTokens: 1_250,
      TokenLimit: 2_000,
      RemainingTokens: 750,
      UsageRatio: 1.5,
      PeriodStartUtc: '2026-08-01T00:00:00Z',
      PeriodEndUtc: '2026-09-01T00:00:00Z',
      NextAutomaticResetUtc: '2026-09-01T00:00:00Z',
      HasPartialCost: true,
    });
    if (surface === 'mobile') {
      Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
      renderProfileApp({ usageLimit, appEnvironment: async () => mobilePreviewEnvironment });
      await screen.findByText('OpenParrotAI mobile');
    } else renderProfile({ usageLimit });

    expect(await screen.findByText('1,250 / 2,000 tokens')).toBeInTheDocument();
    expect(screen.getByText('Remaining: 750 tokens')).toBeInTheDocument();
    expect(screen.getByText('Warning')).toBeInTheDocument();
    expect(screen.getByText(/Period: 08\/01\/2026 .* to 09\/01\/2026/)).toBeInTheDocument();
    expect(screen.queryByText(/Next automatic reset:/)).not.toBeInTheDocument();
    expect(screen.queryByText('Some provider calls did not report cost.')).not.toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Usage progress' })).toHaveAttribute('aria-valuenow', '100');
  });

  it('keeps Profile visible when usage loading fails and supports retry', async () => {
    const usageLimit = vi.fn().mockRejectedValueOnce(new Error('Usage service unavailable')).mockResolvedValueOnce({ kind: 'Money', state: 'Normal', estimatedCost: 0.5, moneyLimit: 2, remainingAmount: 1.5 });
    renderProfile({ usageLimit });
    expect(await screen.findByRole('heading', { name: 'user@example.test' })).toBeInTheDocument();
    expect(await screen.findByText('Usage information unavailable')).toBeInTheDocument();
    expect(screen.getByText('Something went wrong. Please try again.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry usage information' }));
    await waitFor(() => expect(usageLimit).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('$0.50 / $2.00')).toBeInTheDocument();
  });

  it('opens bundled, scrollable release notes on mobile without fetching an asset', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    renderProfileApp({ appEnvironment: async () => mobilePreviewEnvironment });

    fireEvent.click(await screen.findByRole('button', { name: 'Release notes' }));

    const dialog = await screen.findByRole('dialog', { name: 'Release notes' });
    const scrollArea = within(dialog).getByTestId('release-notes-scroll');
    const notes = within(scrollArea);
    const [releaseHeading] = notes.getAllByRole('heading', { level: 2, name: /\S/ });
    expect(releaseHeading?.closest('[lang]')).toHaveAttribute('lang', 'en');
    const releaseEntries = notes.getAllByRole('listitem').map((entry) => entry.textContent);
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    const germanNotes = within(screen.getByRole('dialog', { name: 'Versionshinweise' }));
    expect(germanNotes.getAllByRole('listitem').map((entry) => entry.textContent)).toEqual(releaseEntries);
    expect(scrollArea).toHaveClass('release-notes-modal-body');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('cancels account deletion without calling the backend', async () => {
    const deleteAccount = vi.fn();
    renderProfileApp({ deleteAccount });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete your account?' });
    expect(within(dialog).getByText(/deactivated immediately/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(deleteAccount).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'user@example.test' })).toBeInTheDocument();
  });

  it('places the single account deletion button at the end of the avatar actions', async () => {
    renderProfile();
    const remove = await screen.findByRole('button', { name: 'Delete account' });
    const signOut = screen.getByRole('button', { name: 'Sign out' });
    const actions = signOut.closest('.profile-account-actions')!;
    expect(actions).toContainElement(remove);
    expect(actions).toContainElement(screen.getByRole('button', { name: 'Change avatar' }));
    expect(remove).toHaveClass('profile-delete-account');
    expect(signOut.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Delete account' })).toHaveLength(1);
  });

  it('confirms deletion, clears only this account caches and returns to login', async () => {
    const deleted = { ...mockSession, authenticated: false, userId: undefined, email: undefined, loginHint: { baseUrl: mockSession.baseUrl } };
    const deleteAccount = vi.fn(async () => deleted);
    const prefix = `chat-selection:${mockSession.baseUrl}:${mockSession.userId}:`;
    const localeKey = `openparrot.localization.v1:${JSON.stringify([mockSession.baseUrl, mockSession.userId])}`;
    localStorage.setItem(prefix + 'agent', 'private-chat');
    localStorage.setItem(localeKey, '{}');
    localStorage.setItem('chat-selection:another-account:agent', 'keep');
    localStorage.setItem('openparrot-theme-preset', 'ocean');
    queryClient.setQueryData(['private'], { secret: true });
    renderProfileApp({ deleteAccount });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete your account?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete account' }));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(screen.getByText('Your account is deactivated. Data deletion will start within 14 days. This cannot be undone.')).toBeInTheDocument();
    expect(deleteAccount).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(prefix + 'agent')).toBeNull();
    expect(localStorage.getItem(localeKey)).toBeNull();
    expect(localStorage.getItem('chat-selection:another-account:agent')).toBe('keep');
    expect(localStorage.getItem('openparrot-theme-preset')).toBe('ocean');
    expect(queryClient.getQueryData(['private'])).toBeUndefined();
  });

  it('blocks duplicate submissions while account deletion is pending', async () => {
    let finish!: (value: typeof mockSession) => void;
    const deleteAccount = vi.fn(() => new Promise<typeof mockSession>((resolve) => { finish = resolve; }));
    renderProfileApp({ deleteAccount });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete your account?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete account' }));
    await waitFor(() => expect(deleteAccount).toHaveBeenCalledTimes(1));
    const button = screen.getByRole('button', { name: 'Delete account' });
    expect(button).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeDisabled();
    fireEvent.click(button);
    expect(deleteAccount).toHaveBeenCalledTimes(1);
    finish({ ...mockSession, authenticated: false });
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
  });

  it('reports an unconfirmed outcome after a connection loss without claiming success', async () => {
    renderProfileApp({ deleteAccount: async () => { throw { code: 'network_error' }; } });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete your account?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete account' }));
    expect(await screen.findByText(/before this action could be confirmed/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'user@example.test' })).toBeInTheDocument();
    expect(screen.queryByText('Your account is deactivated. Data deletion will start within 14 days. This cannot be undone.')).not.toBeInTheDocument();
  });

  it('returns to sign-in with a separate cache warning when local storage removal fails', async () => {
    localStorage.setItem(`chat-selection:${mockSession.baseUrl}:${mockSession.userId}:agent`, 'private');
    renderProfileApp({ deleteAccount: async () => ({ ...mockSession, authenticated: false }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete your account?' });
    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('storage unavailable'); });
    try {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete account' }));
      expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
      expect(screen.getByText('Account deletion was accepted. Some saved account data could not be removed from this device.')).toBeInTheDocument();
    } finally { remove.mockRestore(); }
  });

  it('keeps the profile on a rejected deletion and reports the error', async () => {
    renderProfileApp({ deleteAccount: async () => { throw { code: 'conflict', message: 'The last administrator cannot be erased.' }; } });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete your account?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete account' }));
    expect(await screen.findByText(/data has changed/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'user@example.test' })).toBeInTheDocument();
  });

  it('reports local cleanup failure separately after the server accepted deletion', async () => {
    renderProfileApp({ deleteAccount: async () => ({ ...mockSession, authenticated: false, warning: 'storage failed', loginHint: {} }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete your account?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete account' }));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(screen.getByText('Account deletion was accepted. Some saved account data could not be removed from this device.')).toBeInTheDocument();
  });

  it('cancels sign-out without ending the session', async () => {
    const logout = vi.fn(async () => ({ ...mockSession, authenticated: false }));
    renderProfileApp({ logout });

    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign out?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(logout).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'user@example.test' })).toBeInTheDocument();
  });

  it('ends the session and returns to the login screen after confirmation', async () => {
    const logout = vi.fn(async () => ({ ...mockSession, authenticated: false, initializing: false, baseUrl: undefined, email: undefined, userId: undefined, role: undefined, sessionId: undefined }));
    queryClient.setQueryData(['private'], { confidential: true });
    renderProfileApp({ logout });

    fireEvent.click(await screen.findByRole('radio', { name: 'Ocean' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign out?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out' }));

    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(queryClient.getQueryData(['private'])).toBeUndefined();
    expect(localStorage.getItem('openparrot-theme-preset')).toBe('ocean');
    expect(document.documentElement).toHaveAttribute('data-op-theme', 'ocean');
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'light');
  });

  it.each(['enumeration', 'removal'])('signs out when native notification %s fails', async (failurePoint) => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    if (failurePoint === 'enumeration') {
      nativeNotifications.active.mockRejectedValueOnce(new Error('Native notification enumeration failed.'));
    } else {
      nativeNotifications.active.mockResolvedValueOnce([{ id: 7 }]);
      nativeNotifications.removeActive.mockRejectedValueOnce(new Error('Native notification removal failed.'));
    }
    const logout = vi.fn(async () => ({
      ...mockSession,
      authenticated: false,
      initializing: false,
      baseUrl: undefined,
      email: undefined,
      userId: undefined,
      role: undefined,
      sessionId: undefined,
    }));
    renderSignOutProbe({ logout });

    fireEvent.click(await screen.findByRole('button', { name: 'Run sign out' }));

    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
  });
});
