import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { PersonalVaultPage, WorkflowResultsPage } from '../pages/WorkspacesPage';
import { LegacyWorkspacesRedirect } from '../pages/LegacyWorkspacesRedirect';
import { PersonalVaultSettings } from '../components/PersonalVaultSettings';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { theme } from '../theme';

afterEach(() => { cleanup(); installApi(tauriApi); });

function Location() { return <div data-testid="location">{useLocation().pathname}</div>; }
function mount(path = '/vault', settings = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<MemoryRouter initialEntries={[path]}><MantineProvider theme={theme}><QueryClientProvider client={client}>
    <Location />{settings ? <PersonalVaultSettings onClose={() => {}} /> : <Routes>
      <Route path="/workspaces" element={<LegacyWorkspacesRedirect />} />
      <Route path="/vault" element={<PersonalVaultPage />} />
      <Route path="/workflows/results" element={<WorkflowResultsPage />} />
    </Routes>}
  </QueryClientProvider></MantineProvider></MemoryRouter>);
}

describe('personal vault and workflow result destinations', () => {
  it.each(['hover', 'focus'])('shows the entire filename on %s', async (interaction) => {
    const name = 'connected-products-daten-und-auswertung-mit-einem-sehr-langen-dateinamen.md';
    installApi(createMockApi({ listWorkspaces: async () => [{ workspaceId: 'current', isRuntimePersonalVault: true }],
      listWorkspaceEntries: async () => [{ name, path: name, kind: 'file' }] }));
    mount();
    const button = await screen.findByRole('button', { name });
    if (interaction === 'hover') fireEvent.mouseEnter(button);
    else fireEvent.focus(button);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(name);
    expect(button).toHaveAccessibleName(name);
  });

  it('opens the fixed runtime vault, including a renamed one, without offering legacy vaults', async () => {
    const listWorkspaceEntries = vi.fn(async () => [{ path: 'note.md', name: 'note.md', kind: 'file' }]);
    installApi(createMockApi({ listWorkspaceEntries, listWorkspaces: async () => [
      { workspaceId: 'legacy', displayName: 'Legacy project' },
      { workspaceId: 'current', displayName: 'My old name', isRuntimePersonalVault: true },
      { workspaceId: 'workflow-results', rootKind: 'workflowResults' },
    ] }));
    mount();
    expect(await screen.findByRole('button', { name: 'note.md' })).toBeInTheDocument();
    expect(listWorkspaceEntries).toHaveBeenCalledWith('current', '');
    expect(screen.queryByText('Legacy project')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New workspace' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open workspace' })).not.toBeInTheDocument();
  });

  it('opens vault settings from a compact desktop icon button', async () => {
    installApi(createMockApi({ listWorkspaceEntries: async () => [], listWorkspaces: async () => [
      { workspaceId: 'current', isRuntimePersonalVault: true },
    ] }));
    mount();
    const button = await screen.findByRole('button', { name: 'Vault settings' });
    expect(button).toHaveClass('mantine-ActionIcon-root');
    expect(button).toHaveTextContent('');
    expect(button.querySelector('svg')).not.toBeNull();
    fireEvent.click(button);
    expect(await screen.findByRole('dialog', { name: 'Personal Vault settings' })).toBeInTheDocument();
  });

  it.each([
    ['/workspaces?vaultPath=notes.md', '/vault', 'current', 'notes.md'],
    ['/workspaces?workflowPlan=plan&workflowPath=summary.md', '/workflows/results', 'workflow-results', 'mine/plan/summary.md'],
  ])('preserves the file target of %s', async (path, destination, workspaceId, filePath) => {
    const previewWorkspaceEntry = vi.fn(async () => ({ text: '# Existing content' }));
    installApi(createMockApi({ previewWorkspaceEntry, listWorkspaceEntries: async () => [], listWorkspaces: async () => [
      { workspaceId: 'current', isRuntimePersonalVault: true },
      { workspaceId: 'workflow-results', rootKind: 'workflowResults' },
    ] }));
    mount(path);
    await waitFor(() => expect(previewWorkspaceEntry).toHaveBeenCalledWith(workspaceId, filePath));
    expect(screen.getByTestId('location')).toHaveTextContent(destination);
  });

  it('does not select an unrelated vault when provisioning has not produced the personal vault', async () => {
    const listWorkspaceEntries = vi.fn(async () => []);
    installApi(createMockApi({ listWorkspaceEntries, listWorkspaces: async () => [{ workspaceId: 'legacy' }] }));
    mount();
    expect(await screen.findByText('Personal Vault unavailable')).toBeInTheDocument();
    expect(listWorkspaceEntries).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('saves user preferences without sending administrative policy or identity fields', async () => {
    const profile = { userId: 'owner', workspaceId: 'current', displayName: 'Personal Vault', enabled: true, agentAccessMode: 'none' as const, deniedFolders: ['Private'], instructionsMarkdown: 'Keep my instructions', linkStyle: 'markdown' };
    const savePersonalVaultPreferences = vi.fn(async () => profile);
    installApi(createMockApi({ getPersonalVault: async () => profile, savePersonalVaultPreferences }));
    mount('/vault', true);
    fireEvent.change(await screen.findByLabelText('Default folder for new files'), { target: { value: 'Inbox' } });
    expect(screen.getByRole('radio', { name: 'Document' })).toBeChecked();
    expect(await screen.findByRole('textbox', { name: 'Vault instructions' })).toHaveTextContent('Keep my instructions');
    fireEvent.click(screen.getByRole('button', { name: 'Save preferences' }));
    await waitFor(() => expect(savePersonalVaultPreferences).toHaveBeenCalledWith({ instructionsMarkdown: 'Keep my instructions', defaultInboxFolder: 'Inbox', templatesFolder: null, linkStyle: 'markdown' }));
    expect(screen.queryByLabelText('Agent access')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Denied folders')).not.toBeInTheDocument();
  });
});
