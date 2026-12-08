import { getLocalization, setLocalization } from '../localization/store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AppearanceProvider } from '../components/AppearanceProvider';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../auth/AuthContext';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { Shell } from '../Shell';

afterEach(() => {
  cleanup();
  setLocalization({ ...getLocalization(), language: 'en' });
  installApi(tauriApi);
  vi.restoreAllMocks();
});

describe('Shell profile navigation', () => {
  it.each([false, true])('keeps Workflow Results available in the desktop shell (wide viewport: %s)', async (wide) => {
    const matchMedia = window.matchMedia;
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ ...matchMedia(query), matches: wide }));
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'workflow-results', rootKind: 'workflowResults', readOnly: true }],
      listWorkspaceEntries: async () => [],
      listNotifications: async () => ({ notifications: [], unreadCount: 0 }),
      listPendingQuestions: async () => ({ questions: [] }),
      usageLimit: async () => ({ state: 'Available' }),
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <AppearanceProvider>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={['/workflows/results']}><AuthProvider><Shell /></AuthProvider></MemoryRouter>
        </QueryClientProvider>
      </AppearanceProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'Workflow results' })).toBeInTheDocument();
    const navigation = document.getElementById('shell-navigation')!;
    expect(within(navigation).getByRole('button', { name: 'Workflows' })).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('desktop-shell')).toBeInTheDocument();
  });

  it('keeps navigation icons usable when the desktop sidebar is collapsed', async () => {
    const matchMedia = window.matchMedia;
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ ...matchMedia(query), matches: query === '(min-width: 48em)' }));
    installApi(createMockApi({
      listSkills: async () => [],
      listNotifications: async () => ({ notifications: [], unreadCount: 0 }),
      listPendingQuestions: async () => ({ questions: [] }),
      usageLimit: async () => ({ state: 'Available' }),
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <AppearanceProvider>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={['/vault']}><AuthProvider><Shell /></AuthProvider></MemoryRouter>
        </QueryClientProvider>
      </AppearanceProvider>,
    );

    const shell = screen.getByTestId('desktop-shell');
    const navigation = document.getElementById('shell-navigation')!;
    const collapse = within(navigation).getByRole('button', { name: 'Collapse navigation' });
    expect(shell).toHaveStyle({ '--op-page-max-width': '1920px' });
    expect(shell).toHaveAttribute('data-navigation-collapsed', 'false');
    expect(collapse).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Toggle navigation' })).toBeInTheDocument();
    expect(navigation.querySelectorAll('.nav-link')).toHaveLength(7);
    expect(shell.querySelector('.mantine-AppShell-header')).toBeNull();

    fireEvent.click(collapse);

    expect(shell).toHaveAttribute('data-navigation-collapsed', 'true');
    expect(within(navigation).getByRole('button', { name: 'Expand navigation' })).toHaveAttribute('aria-expanded', 'false');
    const workspaces = within(navigation).getByRole('button', { name: 'Personal Vault' });
    expect(workspaces.querySelector('svg')).toBeInTheDocument();
    expect(workspaces).toHaveAttribute('data-active', 'true');
    fireEvent.mouseEnter(workspaces);
    expect(await screen.findByRole('tooltip', { name: 'Personal Vault' })).toBeInTheDocument();

    const tasks = within(navigation).getByRole('button', { name: 'Tasks' });
    fireEvent.click(tasks);
    expect(tasks).toHaveAttribute('data-active', 'true');
    fireEvent.mouseEnter(within(navigation).getByRole('button', { name: 'Open user profile' }));
    expect(await screen.findByRole('tooltip', { name: 'Profile' })).toBeInTheDocument();

    fireEvent.click(within(navigation).getByRole('button', { name: 'Expand navigation' }));
    expect(shell).toHaveAttribute('data-navigation-collapsed', 'false');
    expect(within(navigation).getByRole('button', { name: 'Collapse navigation' })).toHaveAttribute('aria-expanded', 'true');
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    fireEvent.click(within(navigation).getByRole('button', { name: 'Projekte' }));
    expect(await screen.findByRole('heading', { name: 'Projekte' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Neues Projekt' })).toBeInTheDocument();
    expect(shell.querySelector('.page-description')).toBeNull();
  });

  it('uses GlobalStatus as the only questions and notifications polling owner', async () => {
    const listPendingQuestions = vi.fn(async () => ({ questions: [] }));
    const listNotifications = vi.fn(async () => ({ notifications: [], unreadCount: 0 }));
    installApi(createMockApi({
      listAgents: async () => [],
      listSkills: async () => [],
      listPendingQuestions,
      listNotifications,
      usageLimit: async () => ({ state: 'Available' }),
      getChatMessages: async () => [],
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <AppearanceProvider>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={['/chats']}><AuthProvider><Shell /></AuthProvider></MemoryRouter>
        </QueryClientProvider>
      </AppearanceProvider>,
    );

    await screen.findByRole('button', { name: 'Open notifications' });
    await waitFor(() => {
      expect(listPendingQuestions).toHaveBeenCalledTimes(1);
      expect(listNotifications).toHaveBeenCalledTimes(1);
    });
  });

  it('opens activity, profile and app information from the footer in a narrow desktop window', async () => {
    installApi(createMockApi({
      listSkills: async () => [],
      listNotifications: async () => ({ notifications: [{ notificationId: 'notice', kind: 'Info', title: 'Build finished', message: 'Ready to review' }], unreadCount: 1 }),
      listPendingQuestions: async () => ({ questions: [] }),
      usageLimit: async () => ({ state: 'Available' }),
      getProfile: async () => ({ displayName: 'OpenParrot User', email: 'user@example.test' }),
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <AppearanceProvider>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={['/skills']}><AuthProvider><Shell /></AuthProvider></MemoryRouter>
        </QueryClientProvider>
      </AppearanceProvider>,
    );

    const menu = screen.getByRole('button', { name: 'Toggle navigation' });
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    const footer = screen.getByRole('button', { name: 'Open user profile' });
    const footerActions = within(footer.closest('.shell-footer')!);
    expect(footerActions.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
      'Open notifications', 'Open user profile', 'About OpenParrotAI',
    ]);
    const notifications = footerActions.getByRole('button', { name: 'Open notifications' });
    fireEvent.click(within(notifications).getByText('Notifications'));
    const activity = await screen.findByRole('dialog', { name: 'Activity' });
    expect(await within(activity).findByText('Build finished')).toBeInTheDocument();
    fireEvent.click(within(activity).getByRole('button', { name: 'Close activity' }));
    await waitFor(() => expect(activity).not.toBeInTheDocument());

    expect(screen.queryByRole('button', { name: 'Profile' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open profile' })).not.toBeInTheDocument();
    await waitFor(() => expect(footer).toHaveTextContent('OpenParrot User'));
    expect(footer).toHaveTextContent('user@example.test');
    expect(footer).not.toHaveTextContent('Secure native session');
    fireEvent.click(footer);
    expect(await screen.findByRole('heading', { name: 'Profile' })).toBeInTheDocument();
    expect(footer).toHaveAttribute('data-active', 'true');
    expect(menu).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(menu);
    const about = footerActions.getByRole('button', { name: 'About OpenParrotAI' });
    fireEvent.click(within(about).getByText('About OpenParrotAI'));
    expect(await screen.findByRole('heading', { level: 1, name: 'About OpenParrotAI' })).toBeInTheDocument();
    expect(about).toHaveAttribute('aria-current', 'page');
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });
});
