import { getLocalization, setLocalization } from '../localization/store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AppearanceProvider } from '../components/AppearanceProvider';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { AuthProvider } from '../auth/AuthContext';
import { ConfirmationProvider } from '../components/ConfirmationProvider';
import { AppEnvironmentProvider, type AppEnvironment } from '../lib/environment';
import { installApi, tauriApi } from '../lib/ipc';
import { createMockApi } from '../lib/mockApi';
import { useMarkdownNavigation } from '../lib/useMarkdownNavigation';
import { MobileShell } from '../mobile/MobileShell';

vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: async () => true,
  requestPermission: async () => 'granted',
  onAction: async () => ({ unregister: async () => undefined }),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: async () => () => undefined,
}));

vi.mock('../components/MarkdownEditor', () => ({
  MarkdownEditor: ({ value, onChange, editorLabel }: { value: string; onChange(value: string): void; editorLabel: string }) => (
    <textarea aria-label={editorLabel} value={value} onChange={(event) => onChange(event.currentTarget.value)} />
  ),
}));

const mobileEnvironment: AppEnvironment = {
  surface: 'mobile',
  os: 'ios',
  architecture: 'aarch64',
  version: '0.9.0',
  capabilities: {
    secureStorage: true,
    nativeNotifications: true,
    documentPicker: true,
    shareSheet: false,
    clipboardImage: false,
    windowState: false,
    admin: false,
    workflowEditing: false,
    skillEditing: false,
  },
};

function setTabletViewport(tablet: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query === '(min-width: 768px)' ? tablet : false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

function LocationProbe() {
  const location = useLocation();
  const navigationType = useNavigationType();
  return <output data-testid="location" data-navigation-type={navigationType}>{location.pathname}{location.search}</output>;
}

function RouterBackProbe() {
  const navigate = useNavigate();
  return <button data-testid="router-back" onClick={() => navigate(-1)}>Simulate system back</button>;
}

function WorkflowResultLinkProbe() {
  const { onWorkflowResultLink } = useMarkdownNavigation();
  return <button onClick={() => onWorkflowResultLink({ planId: 'plan', path: 'summary.md' })}>Open workflow result link</button>;
}

function renderMobileShell(route = '/chats') {
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
  installApi(createMockApi({
    appEnvironment: async () => mobileEnvironment,
    listAgents: async () => [{ agentId: 'alice', displayName: 'Alice', kind: 'UserAgent' }],
    listSkills: async () => [],
    getChatMessages: async () => ({ messages: [] }),
    listTasks: async () => ({
      tasks: [
        { taskId: 'backlog-1', title: 'Draft release', description: 'Prepare a release draft.', status: 'Backlog', agentId: 'alice' },
        { taskId: 'active-1', title: 'Ship release', description: 'Publish the release.', status: 'InProgress', agentId: 'alice' },
      ],
    }),
    listWorkspaces: async () => ({
      workspaces: [{ workspaceId: 'notes', isRuntimePersonalVault: true, name: 'Product notes', description: 'Release planning' }],
    }),
    listWorkspaceEntries: async () => ({
      entries: [{ path: 'launch.md', name: 'launch.md', kind: 'file' }],
    }),
    previewWorkspaceEntry: async () => ({
      text: '# Launch plan',
      contentType: 'text/markdown',
      size: 13,
      truncated: false,
    }),
    listNotifications: async () => ({ notifications: [], unreadCount: 0 }),
    listPendingQuestions: async () => ({ questions: [] }),
    usageLimit: async () => ({ state: 'Available' }),
    getProfile: async () => ({ displayName: 'Mobile User' }),
    fetchMedia: async () => ({ mediaType: 'image/png', base64Data: 'iVBORw0KGgo=' }),
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <AppearanceProvider>
      <Notifications />
      <QueryClientProvider client={client}>
        <ConfirmationProvider>
          <MemoryRouter initialEntries={[route]}>
            <AuthProvider>
              <AppEnvironmentProvider>
                <MobileShell />
                <LocationProbe />
                <RouterBackProbe />
                <WorkflowResultLinkProbe />
              </AppEnvironmentProvider>
            </AuthProvider>
          </MemoryRouter>
        </ConfirmationProvider>
      </QueryClientProvider>
    </AppearanceProvider>,
  );
}

afterEach(() => {
  cleanup();
  setLocalization({ ...getLocalization(), language: 'en' });
  installApi(tauriApi);
  setTabletViewport(false);
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
});

describe('MobileShell', () => {
  it('uses one compact page header without the logo or page subtitle', async () => {
    setTabletViewport(false);
    renderMobileShell('/jobs');

    const shell = await screen.findByTestId('mobile-shell');
    const header = shell.querySelector('.mobile-shell-header');
    expect(header).not.toBeNull();
    expect(within(header as HTMLElement).getByRole('heading', { name: 'Jobs' })).toBeInTheDocument();
    expect(within(header as HTMLElement).getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    expect(within(header as HTMLElement).getByRole('button', { name: 'Open notifications' })).toBeInTheDocument();
    expect(within(header as HTMLElement).queryByRole('img', { name: 'OpenParrotAI' })).not.toBeInTheDocument();
    expect(screen.queryByText('Manage scheduled jobs for the selected user, assign an agent, and control recurring execution.')).not.toBeInTheDocument();
  });

  it.each([false, true])('renders five destinations without Tasks or Results (tablet: %s)', async (tablet) => {
    setTabletViewport(tablet);
    renderMobileShell();

    const navigation = await screen.findByTestId(tablet ? 'mobile-navigation-rail' : 'mobile-bottom-navigation');
    expect(within(navigation).getAllByRole('button').map((button) => button.getAttribute('aria-label')))
      .toEqual(['Projects', 'Chats', 'Personal Vault', 'Jobs', 'Skills']);
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    expect(within(navigation).getAllByRole('button').map((button) => button.getAttribute('aria-label')))
      .toEqual(['Projekte', 'Chats', 'Personal Vault', 'Jobs', 'Skills']);
    fireEvent.click(within(navigation).getByRole('button', { name: 'Projekte' }));
    const header = (await screen.findByTestId('mobile-shell')).querySelector('.mobile-shell-header') as HTMLElement;
    expect(within(header).getByRole('heading', { name: 'Projekte' })).toBeInTheDocument();
    expect(await within(header).findByRole('button', { name: 'Neues Projekt' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tasks' })).not.toBeInTheDocument();
  });

  it('opens Profile from the header avatar while retaining direct Skills and Profile routes', async () => {
    setTabletViewport(false);
    renderMobileShell('/skills');

    expect(await screen.findByRole('heading', { name: 'Skills' })).toBeInTheDocument();
    const profile = screen.getByRole('button', { name: 'Open user profile' });
    await waitFor(() => expect(profile.querySelector('img')).toHaveAttribute('src', expect.stringContaining('data:image/png;base64,')));

    fireEvent.click(profile);
    expect(await screen.findByRole('heading', { name: 'Profile' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Appearance' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/profile');
  });

  it('opens vault settings from a compact mobile icon button', async () => {
    setTabletViewport(false);
    renderMobileShell('/vault');
    const button = await screen.findByRole('button', { name: 'Vault settings' });
    expect(button).toHaveClass('mantine-ActionIcon-root');
    expect(button).toHaveAttribute('data-variant', 'subtle');
    expect(button).toHaveTextContent('');
    fireEvent.click(button);
    expect(await screen.findByRole('dialog', { name: 'Personal Vault settings' })).toBeInTheDocument();
  });

  it('uses chat-style plus buttons for mobile creation actions', async () => {
    setTabletViewport(false);
    renderMobileShell('/jobs');
    const job = await screen.findByRole('button', { name: 'New job' });
    expect(job).toHaveClass('mobile-page-create-trigger');
    expect(job).toHaveAttribute('data-variant', 'subtle');
    expect(job.closest('.jobs-card')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Personal Vault' }));
    expect(await screen.findByPlaceholderText('Search vault')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New workspace' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Skills' }));
    expect((await screen.findByRole('button', { name: 'New skill' }))).toHaveClass('mobile-page-create-trigger');
  });

  it('keeps refresh controls on Chats, Jobs and Skills', async () => {
    setTabletViewport(false);
    renderMobileShell('/chats');

    expect(await screen.findByRole('button', { name: 'Refresh' })).toHaveAttribute('data-variant', 'subtle');

    fireEvent.click(screen.getByRole('button', { name: 'Personal Vault' }));
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Jobs' }));
    expect(await screen.findByRole('button', { name: 'Refresh' })).toHaveClass('mobile-page-refresh-trigger');

    fireEvent.click(screen.getByRole('button', { name: 'Skills' }));
    expect(await screen.findByRole('button', { name: 'Refresh' })).toHaveClass('mobile-page-refresh-trigger');

    fireEvent.click(screen.getByRole('button', { name: 'Open user profile' }));
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument();
  });

  it('switches to the navigation rail at the tablet breakpoint', async () => {
    setTabletViewport(true);
    renderMobileShell('/jobs');

    const shell = await screen.findByTestId('mobile-shell');
    expect(shell).toHaveAttribute('data-layout', 'tablet');
    expect(screen.getByTestId('mobile-navigation-rail')).toBeInTheDocument();
    expect(screen.queryByTestId('mobile-bottom-navigation')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Jobs' })).toHaveAttribute('aria-current', 'page');
  });

  it('drills from phone workspace files into a full-width editor and back', async () => {
    setTabletViewport(false);
    renderMobileShell('/vault');

    expect(await screen.findByTestId('workspace-phone-files')).toBeInTheDocument();
    expect(screen.queryByTestId('workspace-phone-editor')).not.toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: 'launch.md' }));
    expect(await screen.findByTestId('workspace-phone-editor')).toBeInTheDocument();
    expect(screen.queryByTestId('workspace-phone-files')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to files' })).toHaveClass('mobile-page-back-trigger');
    for (const name of ['Back to files', 'Copy to clipboard', 'Download', 'Save']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('data-variant', 'subtle');
      expect(screen.getByRole('button', { name })).toHaveClass('mantine-ActionIcon-root');
    }
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(await screen.findByRole('textbox', { name: 'Workspace Markdown editor' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Back to files' }));
    expect(await screen.findByTestId('workspace-phone-files')).toBeInTheDocument();
    expect(screen.queryByTestId('workspace-phone-editor')).not.toBeInTheDocument();

    expect(await screen.findByRole('heading', { name: 'Personal Vault' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open workspace' })).not.toBeInTheDocument();
  });

  it('keeps the workspace browser and editor together on mobile tablets', async () => {
    setTabletViewport(true);
    renderMobileShell('/vault');

    expect(await screen.findByPlaceholderText('Search vault')).toBeInTheDocument();
    expect(screen.getByText('Select a file')).toBeInTheDocument();
    expect(screen.queryByTestId('workspace-phone-files')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back to files' })).not.toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: 'launch.md' }));
    expect(await screen.findByRole('textbox', { name: 'Workspace Markdown editor' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search vault')).toBeInTheDocument();
  });

  it('unwinds phone workspace stages before system back can leave the route', async () => {
    setTabletViewport(false);
    renderMobileShell('/vault');

    fireEvent.click(await screen.findByRole('button', { name: 'launch.md' }));
    expect(await screen.findByTestId('workspace-phone-editor')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('router-back'));
    expect(await screen.findByTestId('workspace-phone-files')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/vault');

    expect(screen.queryByRole('button', { name: 'Open workspace' })).not.toBeInTheDocument();
  });

  it.each(['/tasks', '/workflows', '/agents', '/settings/providers'])('redirects excluded route %s to chats', async (route) => {
    setTabletViewport(false);
    renderMobileShell(route);

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/chats'));
    expect(screen.getByRole('button', { name: 'Chats' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('heading', { name: 'Workflows' })).not.toBeInTheDocument();
    expect(document.querySelector('[data-mobile-page="tasks"]')).not.toBeInTheDocument();
  });

  it.each([false, true].flatMap((tablet) => [
    '/workflows/results',
    '/workflows/results?workflowPlan=plan&workflowPath=summary.md',
    '/workspaces?workflowPlan=plan&workflowPath=summary.md',
    '/workspaces?workflowPlan=plan',
    '/workspaces?workflowPath=summary.md',
  ].map((route) => ({ tablet, route }))))('redirects result route $route to chats without rendering results (tablet: $tablet)', async ({ tablet, route }) => {
    setTabletViewport(tablet);
    renderMobileShell(route);

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/chats$/));
    expect(screen.getByTestId('location')).toHaveAttribute('data-navigation-type', 'REPLACE');
    expect(screen.getByRole('button', { name: 'Chats' })).toHaveAttribute('aria-current', 'page');
    expect(document.querySelector('[data-mobile-page="workflows/results"]')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Workflow results' })).not.toBeInTheDocument();
  });

  it.each([false, true])('redirects workflow result links opened within the app to chats (tablet: %s)', async (tablet) => {
    setTabletViewport(tablet);
    renderMobileShell('/jobs');

    fireEvent.click(screen.getByRole('button', { name: 'Open workflow result link' }));

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/chats$/));
    expect(screen.getByTestId('location')).toHaveAttribute('data-navigation-type', 'REPLACE');
    expect(document.querySelector('[data-mobile-page="workflows/results"]')).not.toBeInTheDocument();
  });

  it.each([false, true])('preserves legacy Personal Vault links (tablet: %s)', async (tablet) => {
    setTabletViewport(tablet);
    renderMobileShell('/workspaces?vaultPath=launch.md');

    expect(await screen.findByRole('textbox', { name: 'Workspace Markdown editor' })).toHaveValue('# Launch plan');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/vault$/));
  });
});
