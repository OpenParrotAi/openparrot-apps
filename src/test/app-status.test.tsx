import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppearanceProvider } from '../components/AppearanceProvider';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';
import { AppStatusProvider } from '../lib/appStatus';
import { AppEnvironmentProvider, mobilePreviewEnvironment } from '../lib/environment';
import { createMockApi, mockSession } from '../lib/mockApi';
import { installApi } from '../lib/ipc';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { getLocalization, setLocalization } from '../localization/store';
import type { UpdateStatus } from '../types';

const wrapper = (content: ReactNode) => (
  <MemoryRouter>
    <AppearanceProvider>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AuthProvider>
          <AppStatusProvider>
            <AppEnvironmentProvider>{content}</AppEnvironmentProvider>
          </AppStatusProvider>
        </AuthProvider>
      </QueryClientProvider>
    </AppearanceProvider>
  </MemoryRouter>
);

afterEach(() => { cleanup(); setLocalization({ ...getLocalization(), language: 'en' }); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('app compatibility and updates', () => {
  it('shows bundled app information and reuses the running startup update check', async () => {
    const upToDate: UpdateStatus = { state: 'upToDate', currentVersion: '0.9.0', downloads: [], compatibilityConfirmed: false, fromCache: false };
    const download = { label: 'Download AppImage', url: 'https://github.com/OpenParrotAi/openparrot-apps/releases/download/v0.9.1/app.AppImage' };
    let finishStartup: (status: UpdateStatus) => void = () => undefined;
    let failRecheck: (reason: Error) => void = () => undefined;
    const startup = new Promise<UpdateStatus>((resolve) => { finishStartup = resolve; });
    const recheck = new Promise<UpdateStatus>((_, reject) => { failRecheck = reject; });
    const checkForUpdates = vi.fn<() => Promise<UpdateStatus>>()
      .mockReturnValueOnce(startup)
      .mockReturnValueOnce(recheck)
      .mockResolvedValue({ ...upToDate, state: 'available', latestVersion: '0.9.1', downloads: [download] });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const fetch = vi.spyOn(globalThis, 'fetch');
    installApi(createMockApi({ checkForUpdates }));
    render(wrapper(<App />));

    const about = await screen.findByRole('button', { name: 'About OpenParrotAI' });
    fireEvent.click(about);
    const version = await screen.findByRole('region', { name: 'App version' });
    expect(version).toHaveTextContent('OpenParrotAI desktop');
    expect(version).toHaveTextContent('x86_64 · Version 0.9.0');
    const updates = within(screen.getByRole('region', { name: 'Update status' }));
    expect(updates.getByText('Checking for updates…')).toBeInTheDocument();
    expect(checkForUpdates).toHaveBeenCalledTimes(1);
    const notes = within(screen.getByRole('region', { name: 'Release notes' }));
    const [releaseHeading] = notes.getAllByRole('heading', { level: 3, name: /\S/ });
    expect(releaseHeading?.closest('[lang]')).toHaveAttribute('lang', 'en');
    const releaseEntries = notes.getAllByRole('listitem').map((entry) => entry.textContent);
    expect(fetch).not.toHaveBeenCalled();

    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Über OpenParrotAI' })).toBeInTheDocument();
    const germanNotes = within(screen.getByRole('region', { name: 'Versionshinweise' }));
    expect(germanNotes.getAllByRole('listitem').map((entry) => entry.textContent)).toEqual(releaseEntries);
    act(() => setLocalization({ ...getLocalization(), language: 'en' }));

    const newestText = 'This is the newest compatible app release available for this platform.';
    finishStartup(upToDate);
    expect(await updates.findByText(newestText)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open user profile' }));
    await screen.findByRole('heading', { level: 1, name: 'Profile' });
    fireEvent.click(about);
    expect(await updates.findByText('Checking for updates…')).toBeInTheDocument();
    expect(updates.getByText(newestText)).toBeInTheDocument();
    expect(checkForUpdates).toHaveBeenCalledTimes(2);

    failRecheck(new Error('offline'));
    expect(await updates.findByText('Update information could not be loaded. Try again.')).toBeInTheDocument();
    fireEvent.click(updates.getByRole('button', { name: 'Check for updates' }));
    expect(await updates.findByText('Version 0.9.1 is available')).toBeInTheDocument();
    expect(checkForUpdates).toHaveBeenCalledTimes(3);
    fireEvent.click(updates.getByRole('button', { name: download.label }));
    expect(open).toHaveBeenCalledWith(download.url, '_blank', 'noopener,noreferrer');

    const profile = screen.getByRole('button', { name: 'Open user profile' });
    fireEvent.click(profile);
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss update notice' }));
    fireEvent.click(about);
    await waitFor(() => expect(checkForUpdates).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(updates.getByRole('button', { name: 'Check for updates' })).toBeEnabled());
    fireEvent.click(profile);
    expect(screen.queryByRole('button', { name: 'Dismiss update notice' })).not.toBeInTheDocument();
  });

  it('blocks a known-incompatible backend and offers the compatible download', async () => {
    const incompatible = {
      state: 'incompatible' as const,
      appVersion: '0.9.0',
      baseUrl: 'https://openparrot.test',
      backendVersion: '3.0.0',
      apiContract: 1,
      minimumAppVersion: '0.9.1',
      message: 'This backend requires a newer OpenParrotAI app.',
    };
    installApi(createMockApi({
      initializeSession: async () => ({ ...mockSession, authenticated: false, baseUrl: undefined }),
      compatibilityStatus: async () => incompatible,
      checkForUpdates: async () => ({
        state: 'available', currentVersion: '0.9.0', latestVersion: '0.9.1',
        downloads: [{ label: 'Download AppImage', url: 'https://github.com/OpenParrotAi/openparrot-apps/releases/download/v0.9.1/app.AppImage' }],
        message: 'A compatible update is available.', compatibilityConfirmed: true, fromCache: false,
      }),
    }));

    render(wrapper(<App />));

    expect(await screen.findByRole('heading', { name: 'App update required' })).toBeInTheDocument();
    expect(screen.getByText(/Installed app: 0.9.0/)).toHaveTextContent('Backend: 3.0.0');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download AppImage' })).toBeInTheDocument());
    expect(screen.queryByText('Chats')).not.toBeInTheDocument();
  });

  it.each([
    ['legacy', 'This server does not publish compatibility information.'],
    ['unavailable', 'The server did not provide compatibility information. Try again later.'],
  ] as const)('displays and dismisses the %s compatibility warning for the current app start', async (state, message) => {
    const unauthenticated = { ...mockSession, authenticated: false, baseUrl: undefined };
    const compatibilityStatus = vi.fn(async () => ({
      state, appVersion: '0.9.0', baseUrl: 'https://openparrot.test', message,
    }));
    installApi(createMockApi({
      initializeSession: async () => unauthenticated,
      compatibilityStatus,
      checkForUpdates: vi.fn(async () => ({
        state: 'upToDate' as const, currentVersion: '0.9.0', downloads: [], compatibilityConfirmed: false, fromCache: false,
      })),
    }));

    const firstAppStart = render(wrapper(<App />));

    const noticeTitle = await screen.findByText('Backend compatibility is unverified');
    const notice = noticeTitle.closest('[role="alert"]');
    expect(notice).not.toBeNull();
    fireEvent.click(within(notice as HTMLElement).getByRole('button', { name: 'Dismiss compatibility warning' }));
    await waitFor(() => expect(screen.queryByText('Backend compatibility is unverified')).not.toBeInTheDocument());

    window.dispatchEvent(new Event('focus'));
    await waitFor(() => expect(compatibilityStatus).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Backend compatibility is unverified')).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();

    firstAppStart.unmount();
    render(wrapper(<App />));
    expect(await screen.findByText('Backend compatibility is unverified')).toBeInTheDocument();
  });

  it('dismisses stacked mobile compatibility and update notices independently', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    installApi(createMockApi({
      appEnvironment: async () => mobilePreviewEnvironment,
      initializeSession: async () => ({ ...mockSession, authenticated: false, baseUrl: undefined }),
      compatibilityStatus: async () => ({ state: 'legacy', appVersion: '0.9.0', baseUrl: 'https://openparrot.test', message: 'Compatibility unverified.' }),
      checkForUpdates: async () => ({ state: 'available', currentVersion: '0.9.0', latestVersion: '0.9.1', downloads: [], compatibilityConfirmed: false, fromCache: false }),
    }));
    render(wrapper(<App />));
    const closeWarning = await screen.findByRole('button', { name: 'Dismiss compatibility warning' });
    await screen.findByRole('button', { name: 'Dismiss update notice' });
    await waitFor(() => expect(document.body).toHaveAttribute('data-app-surface', 'mobile'));
    expect(closeWarning.closest('.app-status-notices')).toHaveClass('app-top-notice');
    fireEvent.click(closeWarning);
    expect(screen.queryByText('Backend compatibility is unverified')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss update notice' }));
    expect(screen.queryByText('OpenParrotAI 0.9.1 is available')).not.toBeInTheDocument();
  });

  it('dismisses an optional update notice for the current app start', async () => {
    installApi(createMockApi({
      initializeSession: async () => ({ ...mockSession, authenticated: false, baseUrl: undefined }),
      compatibilityStatus: async () => ({
        state: 'compatible', appVersion: '0.9.0', baseUrl: 'https://openparrot.test',
        backendVersion: '0.9.0', apiContract: 1, minimumAppVersion: '0.9.0',
      }),
      checkForUpdates: async () => ({
        state: 'available', currentVersion: '0.9.0', latestVersion: '0.9.1',
        downloads: [{ label: 'Download AppImage', url: 'https://github.com/OpenParrotAi/openparrot-apps/releases/download/v0.9.1/app.AppImage' }],
        message: 'A compatible update is available.', compatibilityConfirmed: true, fromCache: false,
      }),
    }));

    render(wrapper(<App />));

    const noticeTitle = await screen.findByText('OpenParrotAI 0.9.1 is available');
    const notice = noticeTitle.closest('[role="alert"]');
    expect(notice).not.toBeNull();
    fireEvent.click(within(notice as HTMLElement).getByRole('button', { name: 'Dismiss update notice' }));
    await waitFor(() => expect(screen.queryByText('OpenParrotAI 0.9.1 is available')).not.toBeInTheDocument());
  });
});
