import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { Notifications, notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorView } from '@codemirror/view';
import { WorkspacesPage } from '../pages/WorkspacesPage';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { theme } from '../theme';
import { MemoryRouter } from 'react-router-dom';
import { ConfirmationProvider } from '../components/ConfirmationProvider';
import { getLocalization, setLocalization, setLoginLanguage } from '../localization/store';
import * as noteExport from '../lib/noteExport';

const initialLocalization = getLocalization();

const openUrl = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl }));

afterEach(() => {
  cleanup();
  notifications.clean();
  installApi(tauriApi);
  openUrl.mockReset();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  setLocalization(initialLocalization);
  setLoginLanguage('en');
});

describe('workspace Markdown integration', () => {
  it('protects a project vault note with its loaded version and preserves a conflicting draft', async () => {
    const mutateWorkspaceEntry = vi.fn(async () => { throw { code: 'conflict', status: 409 }; });
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, displayName: 'Personal Vault', accessMode: 'readWrite' }],
      listWorkspaceEntries: async () => [{ path: 'decision.md', name: 'decision.md', kind: 'file' }],
      previewWorkspaceEntry: async () => ({ text: '# Original', version: 'source-version', truncated: false }),
      mutateWorkspaceEntry,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme}><Notifications /><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'decision.md' }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Markdown' }));
    const editor = EditorView.findFromDOM(await screen.findByRole('textbox', { name: 'Workspace Markdown editor' }));
    act(() => editor!.dispatch({ changes: { from: 0, to: editor!.state.doc.length, insert: '# My decision' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mutateWorkspaceEntry).toHaveBeenCalledWith('vault', 'saveFile', { path: 'decision.md', text: '# My decision', expectedVersion: 'source-version' }));
    expect(await screen.findByText('Your draft was kept. Reload the file before applying your changes.')).toBeInTheDocument();
    expect(editor!.state.doc.toString()).toBe('# My decision');
  });

  it('filters workspace entries when the search text changes', async () => {
    const searchWorkspace = vi.fn(async () => [{ path: 'rust-use-cases.md', name: 'rust-use-cases.md', kind: 'file' }]);
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal vault', provider: 'markdown' }],
      listWorkspaceEntries: async () => [
        { path: 'meeting-notes.md', name: 'meeting-notes.md', kind: 'file' },
        { path: 'rust-use-cases.md', name: 'rust-use-cases.md', kind: 'file' },
      ],
      searchWorkspace,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);

    expect(await screen.findByRole('button', { name: 'meeting-notes.md' })).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search vault'), { target: { value: 'rust' } });

    await waitFor(() => expect(searchWorkspace).toHaveBeenCalledWith('vault', 'rust', ''));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'meeting-notes.md' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'rust-use-cases.md' })).toBeInTheDocument();
    });
  });

  it.each([
    [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal vault', provider: 'markdown' }, 'Search vault'],
    [{ workspaceId: 'workflow-results', displayName: 'Workflow Results', rootKind: 'workflowResults', readOnly: true }, 'Search results'],
  ])('searches %s from the open directory', async (workspace, placeholder) => {
    const searchWorkspace = vi.fn(async () => [{ path: 'projects/active/match.md', name: 'match.md', kind: 'file' }]);
    installApi(createMockApi({
      listWorkspaces: async () => [workspace],
      listWorkspaceEntries: async (_workspaceId, path) => path === ''
        ? [{ path: 'projects', name: 'projects', kind: 'folder' }]
        : [{ path: 'projects/active', name: 'active', kind: 'folder' }],
      searchWorkspace,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage kind={workspace.workspaceId === 'workflow-results' ? 'results' : 'vault'} /></QueryClientProvider></MantineProvider></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'projects' }));
    fireEvent.click(await screen.findByRole('button', { name: 'active' }));
    fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: 'match' } });

    await waitFor(() => expect(searchWorkspace).toHaveBeenCalledWith(workspace.workspaceId, 'match', 'projects/active'));
  });

  it.each(['saved', 'cancelled'] as const)('exports the unsaved draft and preserves dirty/save behavior when %s', async (status) => {
    const mutateWorkspaceEntry = vi.fn(async () => ({}));
    let finishExport!: () => void;
    const pendingExport = new Promise<void>(resolve => { finishExport = resolve; });
    const saveWorkspaceNoteAs = vi.fn(async () => { await pendingExport; return { status, fileName: 'My Notes.md' }; });
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal vault', provider: 'markdown' }],
      listWorkspaceEntries: async () => [{ path: 'My Notes.md', name: 'My Notes.md', kind: 'file' }],
      previewWorkspaceEntry: async () => ({ text: '# Original' }),
      mutateWorkspaceEntry,
      saveWorkspaceNoteAs,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'My Notes.md' }));
    expect(await screen.findByRole('textbox', { name: 'Workspace Markdown editor' })).toHaveTextContent('Original');
    expect(screen.queryByLabelText('Workspace Markdown preview')).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Split' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Preview' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'Markdown' }));
    const editable = await screen.findByRole('textbox', { name: 'Workspace Markdown editor' });
    const editor = EditorView.findFromDOM(editable);
    expect(editor).not.toBeNull();
    act(() => editor!.dispatch({ changes: { from: 0, to: editor!.state.doc.length, insert: '# Changed' } }));
    const save = screen.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Markdown (.md)' }));
    await waitFor(() => expect(saveWorkspaceNoteAs).toHaveBeenCalledWith({ language: 'en', fileName: 'My Notes.md', format: 'markdown', base64Data: btoa('# Changed') }));
    expect(screen.getByRole('button', { name: 'Export' })).toHaveAttribute('data-loading', 'true');
    await act(async () => finishExport());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Export' })).not.toHaveAttribute('data-loading'));
    if (status === 'saved') expect(await screen.findByText('My Notes.md was saved.')).toBeInTheDocument();
    else expect(screen.queryByText('My Notes.md was saved.')).not.toBeInTheDocument();
    expect(mutateWorkspaceEntry).not.toHaveBeenCalled();
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(mutateWorkspaceEntry).toHaveBeenCalledWith('vault', 'saveFile', { path: 'My Notes.md', text: '# Changed' }));
  });

  it.each([
    ['markdown', 'Markdown (.md)'],
    ['docx', 'Word (.docx)'],
    ['pdf', 'PDF (.pdf)'],
  ] as const)('keeps the draft and allows retry after a native %s export failure', async (format, label) => {
    const bytes = new TextEncoder().encode('generated document');
    const generateNoteFile = vi.spyOn(noteExport, 'generateNoteFile').mockResolvedValue({ bytes, warnings: [] });
    const saveWorkspaceNoteAs = vi.fn()
      .mockRejectedValueOnce({ code: 'export_failed', message: 'The document could not be saved.' })
      .mockResolvedValueOnce({ status: 'cancelled' });
    const mutateWorkspaceEntry = vi.fn();
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal vault' }],
      listWorkspaceEntries: async () => [{ path: 'notes.md', name: 'notes.md', kind: 'file' }],
      previewWorkspaceEntry: async () => ({ text: '# Original' }),
      saveWorkspaceNoteAs,
      mutateWorkspaceEntry,
    }));
    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(<MemoryRouter><MantineProvider theme={theme} env="test"><Notifications /><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);
      fireEvent.click(await screen.findByRole('button', { name: 'notes.md' }));
      fireEvent.click(await screen.findByRole('radio', { name: 'Markdown' }));
      const editor = EditorView.findFromDOM(await screen.findByRole('textbox', { name: 'Workspace Markdown editor' }));
      act(() => editor!.dispatch({ changes: { from: 0, to: editor!.state.doc.length, insert: '# Unsaved draft' } }));

      fireEvent.click(screen.getByRole('button', { name: 'Export' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: label }));
      expect(await screen.findByText('The export could not be saved.')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Export' })).not.toHaveAttribute('data-loading'));
      expect(editor!.state.doc.toString()).toBe('# Unsaved draft');
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
      expect(mutateWorkspaceEntry).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Export' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: label }));
      await waitFor(() => expect(saveWorkspaceNoteAs).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Export' })).not.toHaveAttribute('data-loading'));
      expect(generateNoteFile).toHaveBeenNthCalledWith(2, format, '# Unsaved draft', 'vault');
      expect(editor!.state.doc.toString()).toBe('# Unsaved draft');
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
      expect(mutateWorkspaceEntry).not.toHaveBeenCalled();
    } finally {
      generateNoteFile.mockRestore();
    }
  });

  it('keeps former drawings as ordinary files and downloads through the authenticated file API', async () => {
    const downloadWorkspaceFile = vi.fn(async () => ({ fileName: 'architecture.excalidraw' }));
    const mutateWorkspaceEntry = vi.fn();
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal vault', accessMode: 'readWrite' }],
      listWorkspaceEntries: async () => [{ path: 'architecture.excalidraw', name: 'architecture.excalidraw', kind: 'file' }],
      previewWorkspaceEntry: async () => ({ text: null, contentType: 'application/octet-stream', size: 42 }),
      downloadWorkspaceFile,
      mutateWorkspaceEntry,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);
    expect(screen.queryByRole('button', { name: 'New canvas' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'architecture.excalidraw' }));
    expect(await screen.findByText('This file type has no in-app preview. You can still manage it from the workspace list.')).toBeInTheDocument();
    expect(document.querySelector('iframe')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy to clipboard' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(downloadWorkspaceFile).toHaveBeenCalledWith('vault', 'architecture.excalidraw'));
    expect(mutateWorkspaceEntry).not.toHaveBeenCalled();
  });

  it.each(['en', 'de'] as const)('shows an icon-only Export menu and tooltip in %s', async language => {
    const saveWorkspaceNoteAs = vi.fn(async () => ({ status: 'cancelled' as const }));
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal Vault' }],
      listWorkspaceEntries: async () => [{ path: 'notes.md', name: 'notes.md', kind: 'file' }],
      previewWorkspaceEntry: async () => ({ text: '# Original' }),
      saveWorkspaceNoteAs,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} env="test"><Notifications /><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'notes.md' }));
    await screen.findByRole('textbox', { name: 'Workspace Markdown editor' });
    act(() => setLoginLanguage(language));

    const button = screen.getByRole('button', { name: 'Export' });
    expect(button.textContent).toBe('');
    expect(button.querySelector('svg')).not.toBeNull();
    expect(screen.queryByRole('button', { name: /Save as|Speichern unter/ })).not.toBeInTheDocument();
    fireEvent.mouseEnter(button.parentElement!);
    expect(await screen.findByRole('tooltip', { name: 'Export' })).toBeInTheDocument();
    fireEvent.mouseLeave(button.parentElement!);
    fireEvent.click(button);
    expect(await screen.findByRole('menuitem', { name: 'Word (.docx)' })).toBeInTheDocument();
    expect(await screen.findByRole('menuitem', { name: 'PDF (.pdf)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Markdown (.md)' }));
    await waitFor(() => expect(saveWorkspaceNoteAs).toHaveBeenCalledWith({ language, fileName: 'notes.md', format: 'markdown', base64Data: btoa('# Original') }));
  });

  it('disables Export for truncated Personal Vault notes', async () => {
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal Vault' }],
      listWorkspaceEntries: async () => [{ path: 'notes.md', name: 'notes.md', kind: 'file' }],
      previewWorkspaceEntry: async () => ({ text: '# Partial', truncated: true }),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme}><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'notes.md' }));
    expect(await screen.findByRole('button', { name: 'Export' })).toBeDisabled();
  });

  it('copies the current editable note content to the clipboard', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal vault', provider: 'markdown' }],
      listWorkspaceEntries: async () => [{ path: 'notes.md', name: 'notes.md', kind: 'file' }],
      previewWorkspaceEntry: async () => ({ text: '# Copy me' }),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'notes.md' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Copy to clipboard' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('# Copy me'));
    expect(await screen.findByText('Note copied to clipboard.')).toBeInTheDocument();
  });

  it('opens external note links in the system default browser', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal vault', provider: 'markdown' }],
      listWorkspaceEntries: async () => [{ path: 'links.md', name: 'links.md', kind: 'file' }],
      previewWorkspaceEntry: async () => ({ text: '[OpenParrot](https://openparrot.ai/docs)' }),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'links.md' }));
    fireEvent.click(await screen.findByRole('link', { name: 'OpenParrot' }), { ctrlKey: true });

    await waitFor(() => expect(openUrl).toHaveBeenCalledWith('https://openparrot.ai/docs'));
  });

  it.each([
    ['New Markdown file', 'Über Café.MARKDOWN', 'createFile', { folderPath: '', name: 'ueber-cafe.md', text: '' }],
    ['New JSON file', 'Configuration.JSON', 'createFile', { folderPath: '', name: 'configuration.json', kind: 'json', text: '{}' }],
    ['New text file', 'Read me', 'createFile', { folderPath: '', name: 'read-me.txt', kind: 'text', text: '' }],
    ['New folder', 'Research', 'createFolder', { folderPath: '', name: 'Research' }],
  ])('creates a new %s through an accessible dialog', async (buttonLabel, name, action, body) => {
    const mutateWorkspaceEntry = vi.fn(async () => ({ path: buttonLabel === 'New Markdown file' ? 'server-note.md' : String(body.name) }));
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal vault', provider: 'markdown' }],
      listWorkspaceEntries: async () => [],
      mutateWorkspaceEntry,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: buttonLabel }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: name } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(mutateWorkspaceEntry).toHaveBeenCalledWith('vault', action, body));
    if (buttonLabel === 'New Markdown file') expect(await screen.findByText('server-note.md', { selector: '[data-testid="document-heading"] .content-heading__title' })).toBeInTheDocument();
  });

  it('renames files through the menu and preserves their Markdown extension', async () => {
    const mutateWorkspaceEntry = vi.fn(async () => ({ path: 'ideas.md' }));
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal vault', provider: 'markdown' }],
      listWorkspaceEntries: async () => [{ path: 'notes.md', name: 'notes.md', kind: 'file' }],
      mutateWorkspaceEntry,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'notes.md' }));
    await screen.findByRole('button', { name: 'Export' });
    fireEvent.click(await screen.findByLabelText('Actions for notes.md'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    fireEvent.change(await screen.findByLabelText('New name'), { target: { value: 'Idées' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

    await waitFor(() => expect(mutateWorkspaceEntry).toHaveBeenCalledWith('vault', 'rename', { path: 'notes.md', name: 'idees.md' }));
    // The server's path wins even when it differs from the proposed name.
    expect(await screen.findByText('ideas.md', { selector: '[data-testid="document-heading"] .content-heading__title' })).toBeInTheDocument();
  });

  it('does not send a rename when the normalized name is unchanged', async () => {
    const mutateWorkspaceEntry = vi.fn();
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal Vault' }],
      listWorkspaceEntries: async () => [{ path: 'my-notes.md', name: 'my-notes.md', kind: 'file' }],
      mutateWorkspaceEntry,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme}><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);
    fireEvent.click(await screen.findByLabelText('Actions for my-notes.md'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    fireEvent.change(await screen.findByLabelText('New name'), { target: { value: 'MY Notes.MD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mutateWorkspaceEntry).not.toHaveBeenCalled();
  });

  it.each(['create', 'rename'] as const)('keeps the %s dialog and input on validation errors and normalized-name collisions', async action => {
    const mutateWorkspaceEntry = vi.fn(async () => { throw { code: 'conflict', status: 409 }; });
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal Vault' }],
      listWorkspaceEntries: async () => [{ path: 'notes.md', name: 'notes.md', kind: 'file' }],
      mutateWorkspaceEntry,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme}><Notifications /><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);
    if (action === 'create') fireEvent.click(await screen.findByRole('button', { name: 'New Markdown file' }));
    else {
      fireEvent.click(await screen.findByLabelText('Actions for notes.md'));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    }
    const input = await screen.findByLabelText(action === 'create' ? 'Name' : 'New name');
    const submit = screen.getByRole('button', { name: action === 'create' ? 'Create' : 'Rename' });
    fireEvent.change(input, { target: { value: '  ' } });
    expect(submit).toBeDisabled();
    fireEvent.change(input, { target: { value: '../outside' } });
    fireEvent.click(submit);
    expect(await screen.findByText('Enter a name without path separators.')).toBeInTheDocument();
    expect(mutateWorkspaceEntry).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'Existing Note' } });
    fireEvent.click(submit);
    await waitFor(() => expect(mutateWorkspaceEntry).toHaveBeenCalledWith('vault', action === 'create' ? 'createFile' : 'rename', action === 'create'
      ? { folderPath: '', name: 'existing-note.md', text: '' }
      : { path: 'notes.md', name: 'existing-note.md' }));
    expect(await screen.findByText('The data has changed. Reload and try again.')).toBeInTheDocument();
    expect(input).toHaveValue('Existing Note');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('edits JSON with the JSON editor and rejects invalid JSON before saving', async () => {
    const mutateWorkspaceEntry = vi.fn(async () => ({}));
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal vault', provider: 'markdown' }],
      listWorkspaceEntries: async () => [{ path: 'settings.json', name: 'settings.json', kind: 'file' }],
      previewWorkspaceEntry: async () => ({ text: '{\n  "enabled": true\n}' }),
      mutateWorkspaceEntry,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'settings.json' }));
    const editor = EditorView.findFromDOM(await screen.findByRole('textbox', { name: 'Workspace JSON editor' }));
    expect(editor).not.toBeNull();
    act(() => editor!.dispatch({ changes: { from: 0, to: editor!.state.doc.length, insert: '{ invalid' } }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(mutateWorkspaceEntry).not.toHaveBeenCalled();
    expect(await screen.findByText(/JSON is invalid:/)).toBeInTheDocument();
  });

  it('shows unsupported files without an editor preview', async () => {
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal vault', provider: 'markdown' }],
      listWorkspaceEntries: async () => [{ path: 'archive.zip', name: 'archive.zip', kind: 'file' }],
      previewWorkspaceEntry: async () => ({ name: 'archive.zip', size: 42, text: null }),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'archive.zip' }));
    expect(await screen.findByText('This file type has no in-app preview. You can still manage it from the workspace list.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Workspace Markdown editor' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Workspace JSON editor' })).not.toBeInTheDocument();
  });

  it('deduplicates the service Root and moves a file without crashing the page', async () => {
    const mutateWorkspaceEntry = vi.fn(async () => ({ path: 'archive/notes.md' }));
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal vault', provider: 'markdown' }],
      listWorkspaceEntries: async () => [{ path: 'notes.md', name: 'notes.md', kind: 'file' }],
      listWorkspaceFolders: async () => ({ Folders: [
        { Path: '', Name: 'Root' },
        { path: '', name: 'Duplicate root' },
        { Path: 'archive', Name: 'Archive' },
      ] }),
      mutateWorkspaceEntry,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);

    fireEvent.click(await screen.findByLabelText('Actions for notes.md'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move' }));
    const destination = await screen.findByRole('combobox', { name: 'Destination folder' });
    expect(screen.getByRole('button', { name: 'Move' })).toBeDisabled();
    await waitFor(() => expect(destination).toBeEnabled());
    fireEvent.keyDown(destination, { key: 'ArrowDown', code: 'ArrowDown' });
    fireEvent.keyDown(destination, { key: 'ArrowDown', code: 'ArrowDown' });
    fireEvent.keyDown(destination, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(destination).toHaveValue('archive — Archive'));
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));

    await waitFor(() => expect(mutateWorkspaceEntry).toHaveBeenCalledWith('vault', 'move', { path: 'notes.md', destinationFolderPath: 'archive' }));
    expect(screen.getByText('Personal Vault')).toBeInTheDocument();
  });

  it('consumes a personal-vault route intent and opens the nested note directly', async () => {
    const previewWorkspaceEntry = vi.fn(async () => ({ Text: '# Linked note' }));
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'personal-1', displayName: 'Personal Vault', isRuntimePersonalVault: true }],
      listWorkspaceEntries: async () => [],
      previewWorkspaceEntry,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter initialEntries={['/workspaces?vaultPath=inbox%2Flinked.md']}><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage /></QueryClientProvider></MantineProvider></MemoryRouter>);

    expect((await screen.findAllByText('inbox/linked.md')).length).toBeGreaterThanOrEqual(1);
    expect(await screen.findByRole('textbox', { name: 'Workspace Markdown editor' })).toHaveTextContent('Linked note');
    expect(previewWorkspaceEntry).toHaveBeenCalledWith('personal-1', 'inbox/linked.md');
  });

  it('navigates structural roots without exposing curation controls there', async () => {
    const listWorkspaceEntries = vi.fn(async (_workspaceId: string, path: string) => path === ''
      ? [{ path: 'mine', name: 'Mine', kind: 'directory' }]
      : [{ path: 'mine/plan-1', name: 'Finished workflow', kind: 'directory', planId: 'plan-1', status: 'Completed', modifiedAt: '2026-08-12T18:30:00Z' }]);
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'workflow-results', displayName: 'Workflow Results', rootKind: 'workflowResults', readOnly: false, accessMode: 'readWrite' }],
      listWorkspaceEntries,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage kind="results" /></QueryClientProvider></MantineProvider></MemoryRouter>);

    expect(screen.queryByRole('button', { name: 'Up one folder' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New Markdown file' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Mine' }));
    expect(await screen.findByRole('button', { name: 'Up one folder' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New Markdown file' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Up one folder' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Up one folder' })).not.toBeInTheDocument());
    expect(await screen.findByRole('button', { name: 'Mine' })).toBeInTheDocument();
  });

  it('shows terminal status and short finish time only on workflow-run folders', async () => {
    const completedAt = '2026-08-12T18:30:00Z';
    setLocalization({ ...getLocalization(), language: 'en', hourCycle: 'h23', timeZone: 'UTC' });
    const expectedFinishedAt = '8/12/26, 18:30';
    const listWorkspaceEntries = vi.fn(async (_workspaceId: string, path: string) => {
      if (path === '') return [{ path: 'mine', name: 'Mine', kind: 'directory', status: 'Completed', modifiedAt: completedAt }];
      if (path === 'mine') return [
        { path: 'mine/completed-plan', name: 'Completed workflow', kind: 'directory', planId: 'completed-plan', status: 'Completed', modifiedAt: completedAt },
        { path: 'mine/failed-plan', name: 'Failed workflow', kind: 'directory', planId: 'failed-plan', status: 'Failed', modifiedAt: 'invalid-date' },
        { path: 'mine/cancelled-plan', name: 'Cancelled workflow', kind: 'directory', planId: 'cancelled-plan', status: 'Cancelled' },
        { path: 'mine/unknown-plan', name: 'Unknown workflow', kind: 'directory', planId: 'unknown-plan', status: 'Paused', modifiedAt: completedAt },
      ];
      return [{ path: 'mine/completed-plan/nodes', name: 'Nested outputs', kind: 'directory', planId: 'completed-plan', status: 'Completed', modifiedAt: completedAt }];
    });
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'workflow-results', displayName: 'Workflow Results', rootKind: 'workflowResults', readOnly: true }],
      listWorkspaceEntries,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage kind="results" /></QueryClientProvider></MantineProvider></MemoryRouter>);

    expect(await screen.findByRole('button', { name: 'Mine' })).toBeInTheDocument();
    expect(container.querySelector('[data-workflow-result-status]')).not.toBeInTheDocument();
    expect(screen.queryByText(expectedFinishedAt)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mine' }));
    await screen.findByRole('button', { name: /Completed workflow/ });
    const completedStatus = container.querySelector('[data-workflow-result-status="completed"]');
    const failedStatus = container.querySelector('[data-workflow-result-status="failed"]');
    const cancelledStatus = container.querySelector('[data-workflow-result-status="cancelled"]');
    expect(completedStatus).toHaveTextContent('Completed');
    expect(completedStatus).toHaveStyle({ color: 'var(--mantine-color-green-text)' });
    expect(failedStatus).toHaveTextContent('Failed');
    expect(failedStatus).toHaveStyle({ color: 'var(--mantine-color-red-text)' });
    expect(cancelledStatus).toHaveTextContent('Cancelled');
    expect(cancelledStatus).toHaveStyle({ color: 'var(--mantine-color-gray-text)' });
    expect(screen.getAllByText(expectedFinishedAt)).toHaveLength(2);
    expect(container.querySelector('[data-workflow-result-status="paused"]')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Completed workflow/ }));
    expect(await screen.findByRole('button', { name: 'Nested outputs' })).toBeInTheDocument();
    expect(container.querySelector('[data-workflow-result-status]')).not.toBeInTheDocument();
    expect(screen.queryByText(expectedFinishedAt)).not.toBeInTheDocument();
  });

  it('confirms before deleting an owned workflow result and refreshes the listing', async () => {
    let resultExists = true;
    const listWorkspaceEntries = vi.fn(async (_workspaceId: string, path: string) => {
      if (path === '') return [{ path: 'mine', name: 'Mine', kind: 'directory' }];
      if (path === 'mine' && resultExists) return [{ path: 'mine/plan-1', name: 'Finished workflow', kind: 'directory', planId: 'plan-1', status: 'Completed', canDelete: true }];
      return [];
    });
    const deleteWorkflowResult = vi.fn(async () => { resultExists = false; });
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'workflow-results', displayName: 'Workflow Results', rootKind: 'workflowResults', readOnly: true }],
      listWorkspaceEntries,
      deleteWorkflowResult,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><ConfirmationProvider><WorkspacesPage kind="results" /></ConfirmationProvider></QueryClientProvider></MantineProvider></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'Mine' }));
    const deleteAction = await screen.findByRole('button', { name: 'Delete Finished workflow' });

    fireEvent.click(deleteAction);
    expect(await screen.findByText('Delete workflow result?')).toBeInTheDocument();
    expect(screen.getByText(/revoke access for everyone it was shared with/i)).toBeInTheDocument();
    expect(deleteWorkflowResult).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(deleteWorkflowResult).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete Finished workflow' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Finished workflow' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleteWorkflowResult).toHaveBeenCalledWith('plan-1'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete Finished workflow' })).not.toBeInTheDocument());
    expect(listWorkspaceEntries.mock.calls.filter(([, path]) => path === 'mine').length).toBeGreaterThanOrEqual(2);
  });

  it('does not offer deletion for a workflow result shared with the current user', async () => {
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'workflow-results', displayName: 'Workflow Results', rootKind: 'workflowResults', readOnly: true }],
      listWorkspaceEntries: async (_workspaceId, path) => path === ''
        ? [{ path: 'shared', name: 'Shared with me', kind: 'directory' }]
        : [{ path: 'shared/plan-2', name: 'Shared workflow', kind: 'directory', planId: 'plan-2', status: 'Completed', canDelete: false }],
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><ConfirmationProvider><WorkspacesPage kind="results" /></ConfirmationProvider></QueryClientProvider></MantineProvider></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'Shared with me' }));
    expect(await screen.findByRole('button', { name: /Shared workflow/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete Shared workflow' })).not.toBeInTheDocument();
  });

  it('keeps a workflow result visible and reports an error when deletion fails', async () => {
    const deleteWorkflowResult = vi.fn(async () => { throw new Error('The workflow result could not be deleted.'); });
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'workflow-results', displayName: 'Workflow Results', rootKind: 'workflowResults', readOnly: true }],
      listWorkspaceEntries: async (_workspaceId, path) => path === ''
        ? [{ path: 'mine', name: 'Mine', kind: 'directory' }]
        : [{ path: 'mine/plan-3', name: 'Failed deletion', kind: 'directory', planId: 'plan-3', status: 'Failed', canDelete: true }],
      deleteWorkflowResult,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><ConfirmationProvider><WorkspacesPage kind="results" /></ConfirmationProvider></QueryClientProvider></MantineProvider></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'Mine' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Failed deletion' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Failed deletion' })).toBeInTheDocument();
  });

  it('lets a shared recipient edit with a version and preserves the draft on conflict', async () => {
    const mutateWorkspaceEntry = vi.fn(async () => { throw { code: 'conflict', status: 409, message: 'The workflow result changed after it was opened. Reload it before saving.' }; });
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'workflow-results', displayName: 'Workflow Results', rootKind: 'workflowResults', readOnly: false, accessMode: 'readWrite' }],
      listWorkspaceEntries: async (_workspaceId, path) => path === ''
        ? [{ path: 'shared', name: 'Shared with me', kind: 'directory' }]
        : path === 'shared'
          ? [{ path: 'shared/plan-2', name: 'Shared workflow', kind: 'directory', planId: 'plan-2', status: 'Completed' }]
          : [{ path: 'shared/plan-2/summary.md', name: 'summary.md', kind: 'file' }, { path: 'shared/plan-2/notes.md', name: 'notes.md', kind: 'file' }],
      previewWorkspaceEntry: async () => ({ text: '# Original', version: 'version-1', truncated: false }),
      mutateWorkspaceEntry,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage kind="results" /></QueryClientProvider></MantineProvider></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'Shared with me' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Shared workflow/ }));
    expect(await screen.findByRole('button', { name: 'New Markdown file' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Actions for summary.md')).not.toBeInTheDocument();
    expect(await screen.findByLabelText('Actions for notes.md')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'notes.md' }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Markdown' }));
    const editor = EditorView.findFromDOM(await screen.findByRole('textbox', { name: 'Workspace Markdown editor' }));
    act(() => editor!.dispatch({ changes: { from: 0, to: editor!.state.doc.length, insert: '# My draft' } }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mutateWorkspaceEntry).toHaveBeenCalledWith('workflow-results', 'saveFile', {
      path: 'shared/plan-2/notes.md', text: '# My draft', expectedVersion: 'version-1',
    }));
    expect(await screen.findByText('Your draft was kept. Reload the shared file before applying your changes.')).toBeInTheDocument();
    expect(editor!.state.doc.toString()).toBe('# My draft');
  });

  it('keeps truncated workflow-result previews read-only', async () => {
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'workflow-results', displayName: 'Workflow Results', rootKind: 'workflowResults', readOnly: false, accessMode: 'readWrite' }],
      listWorkspaceEntries: async (_workspaceId, path) => path === ''
        ? [{ path: 'mine', name: 'Mine', kind: 'directory' }]
        : path === 'mine'
          ? [{ path: 'mine/plan-1', name: 'Owned workflow', kind: 'directory', planId: 'plan-1', status: 'Completed' }]
          : [{ path: 'mine/plan-1/large.md', name: 'large.md', kind: 'file' }],
      previewWorkspaceEntry: async () => ({ text: '# Partial preview', version: 'version-large', truncated: true }),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage kind="results" /></QueryClientProvider></MantineProvider></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'Mine' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Owned workflow/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'large.md' }));

    expect(await screen.findByText('This preview is truncated and cannot be edited safely.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('starts a workflow from the complete curated result', async () => {
    const runWorkflow = vi.fn(async () => ({}));
    installApi(createMockApi({
      listWorkspaces: async () => [{ workspaceId: 'workflow-results', displayName: 'Workflow Results', rootKind: 'workflowResults', readOnly: false, accessMode: 'readWrite' }],
      listWorkspaceEntries: async (_workspaceId, path) => path === ''
        ? [{ path: 'shared', name: 'Shared with me', kind: 'directory' }]
        : [{ path: 'shared/source-plan', name: 'Curated source', kind: 'directory', planId: 'source-plan', status: 'Completed' }],
      listWorkflows: async () => [{ templateId: 'workflow-1', name: 'Follow-up workflow', ownerAgentId: 'jarvis' }],
      runWorkflow,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><WorkspacesPage kind="results" /></QueryClientProvider></MantineProvider></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'Shared with me' }));
    fireEvent.click(await screen.findByLabelText('Run workflow from result source-plan'));
    const workflow = await screen.findByRole('combobox', { name: 'Workflow' });
    fireEvent.keyDown(workflow, { key: 'ArrowDown', code: 'ArrowDown' });
    fireEvent.keyDown(workflow, { key: 'Enter', code: 'Enter' });
    fireEvent.change(screen.getByLabelText('Additional instructions'), { target: { value: 'Continue from this result.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start workflow' }));

    await waitFor(() => expect(runWorkflow).toHaveBeenCalledWith('workflow-1', 'Continue from this result.', 'jarvis', 'source-plan'));
  });
});
