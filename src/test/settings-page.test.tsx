import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { Notifications, notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SettingsPage } from '../admin/settings/SettingsPage';
import { ConfirmationProvider } from '../components/ConfirmationProvider';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { theme } from '../theme';

function renderSettings(route: string, client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })) {
  return render(<MantineProvider theme={theme} defaultColorScheme="dark"><Notifications/><QueryClientProvider client={client}><ConfirmationProvider><MemoryRouter initialEntries={[route]}><Routes><Route path="/settings/*" element={<SettingsPage/>}/></Routes></MemoryRouter></ConfirmationProvider></QueryClientProvider></MantineProvider>);
}

afterEach(() => { notifications.clean(); cleanup(); installApi(tauriApi); });

describe('Tauri settings', () => {
  it('projects a legacy external search provider as disabled without loading native tools', async () => {
    const listTools = vi.fn(async () => []);
    const save = vi.fn(async () => ({ provider: 'Disabled' as const, hasTavilyApiKey: false, searchDepth: 'basic', maxResults: 5, includeAnswer: false }));
    installApi(createMockApi({
      adminGetSearchSettings: async () => ({ provider: 'ExternalTool', externalToolName: 'legacy_native', hasTavilyApiKey: false, searchDepth: 'basic', maxResults: 5, includeAnswer: false }),
      adminListTools: listTools, adminSaveSearchSettings: save, adminListMcpServers: async () => [],
    }));
    renderSettings('/settings/integrations');
    const provider = await screen.findByRole('combobox', { name: 'Provider' });
    await waitFor(() => expect(provider).toHaveValue('Not configured'));
    fireEvent.click(provider);
    expect(screen.getByRole('option', { name: 'Google via Gemini', hidden: true })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Tavily', hidden: true })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /External/i, hidden: true })).not.toBeInTheDocument();
    expect(screen.queryByText('legacy_native')).not.toBeInTheDocument();
    expect(listTools).not.toHaveBeenCalled();
    fireEvent.keyDown(provider, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Save search settings' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ provider: 'Disabled', externalToolName: null })));
  });

  it('discovers MCP tools without approval and approves only the selected revision', async () => {
    const tool = { name: 'get_order_status', modelName: 'mcp_demo_shop_get_order_status', description: 'Read order status', inputSchema: '{"type":"object"}', revision: 'revision-1', approved: false, riskLevel: 'high' };
    const discover = vi.fn(async () => [tool]);
    const approve = vi.fn(async () => [{ ...tool, approved: true }]);
    installApi(createMockApi({
      adminGetSearchSettings: async () => ({ provider: 'Disabled', hasTavilyApiKey: false, searchDepth: 'basic', maxResults: 5, includeAnswer: false }), adminListTools: async () => [],
      adminListMcpServers: async () => [{ serverId: 'demo-shop', displayName: 'Demo Shop', description: 'Fictional orders', enabled: true, transport: 'streamableHttp', url: 'http://demo-shop:8080/mcp' }],
      adminListMcpTools: async () => [], adminDiscoverMcpTools: discover, adminApproveMcpTool: approve,
    }));
    renderSettings('/settings/integrations');
    fireEvent.click(await screen.findByRole('button', { name: 'Load tools from Demo Shop' }));
    expect(await screen.findByText('mcp_demo_shop_get_order_status')).toBeInTheDocument();
    expect(approve).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Approve tool' }));
    await waitFor(() => expect(approve).toHaveBeenCalledWith('demo-shop', { name: 'get_order_status', revision: 'revision-1', approved: true, riskLevel: 'high' }));
    expect(await screen.findByText('Approved')).toBeInTheDocument();
  });

  it('shows MCP discovery errors and marks unsupported transports as not executable', async () => {
    installApi(createMockApi({
      adminGetSearchSettings: async () => ({ provider: 'Disabled', hasTavilyApiKey: false, searchDepth: 'basic', maxResults: 5, includeAnswer: false }), adminListTools: async () => [],
      adminListMcpServers: async () => [
        { serverId: 'local', displayName: 'Local', description: '', enabled: true, transport: 'stdio' },
        { serverId: 'remote', displayName: 'Remote', description: '', enabled: true, transport: 'streamableHttp', url: 'https://example.com/mcp' },
      ], adminListMcpTools: async () => [], adminDiscoverMcpTools: async () => { throw new Error('MCP server unavailable'); },
    }));
    renderSettings('/settings/integrations');
    expect(await screen.findByText('This transport is saved but cannot execute tools. Use Streamable HTTP.')).toBeInTheDocument();
    const buttons = await screen.findAllByRole('button', { name: /Load tools from (Local|Remote)/ });
    expect(buttons[0]).toBeDisabled();
    fireEvent.click(buttons[1]!);
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.');
  });

  it('redirects to Workspace and saves unmodified Markdown through the rich editor', async () => {
    const saveWorkspace = vi.fn(async (body: Record<string, unknown>) => ({ globalInstructions: String(body.globalInstructions), updatedAt: '2026-08-09T12:00:00Z' }));
    installApi(createMockApi({
      adminGetWorkspaceSettings: async () => ({ globalInstructions: '# Original\n\nKeep this spacing.', updatedAt: '2026-08-09T10:00:00Z' }),
      adminSaveWorkspaceSettings: saveWorkspace,
      adminGetChatHistorySettings: async () => ({ warningEnabled: true, warningInputTokenThreshold: 80000, updatedAt: '2026-08-09T10:00:00Z' }),
      adminSaveChatHistorySettings: async (body) => ({ warningEnabled: Boolean(body.warningEnabled), warningInputTokenThreshold: Number(body.warningInputTokenThreshold), updatedAt: '2026-08-09T12:00:00Z' }),
    }));
    renderSettings('/settings');
    expect(await screen.findByText('Shared defaults that apply across the whole workspace.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Workspace' }).style.getPropertyValue('--button-bg')).toBe('var(--mantine-color-accent-filled)');
    expect(screen.getByRole('link', { name: 'Providers' }).style.getPropertyValue('--button-color')).toBe('var(--mantine-color-gray-light-color)');
    expect(screen.getByRole('button', { name: 'Refresh settings' }).style.getPropertyValue('--ai-bg')).toBe('var(--mantine-color-accent-light)');
    expect(await screen.findByRole('textbox', { name: 'Shared instructions' })).toHaveTextContent('Original');
    expect(screen.getByRole('radio', { name: 'Document' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Markdown' }));
    const textbox = screen.getByRole('textbox', { name: 'Shared instructions' });
    const editor = EditorView.findFromDOM(textbox)!;
    await act(async () => { editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: '# Changed\n\nExact whitespace.  ' } }); });
    const saveButton = screen.getByRole('button', { name: 'Save global settings' });
    expect(saveButton.style.getPropertyValue('--button-bg')).toBe('var(--mantine-color-accent-filled)');
    fireEvent.click(saveButton);
    await waitFor(() => expect(saveWorkspace).toHaveBeenCalledWith({ globalInstructions: '# Changed\n\nExact whitespace.  ' }));
  });

  it('uses routed navigation and saves typed provider settings without replacing a blank secret', async () => {
    const saveProvider = vi.fn(async (provider: string, body: Record<string, unknown>) => ({ provider, hasApiKey: true, availableModels: ['gpt-main'], enabledModels: ['gpt-main'], modelPricing: [], ...body, updatedAt: '2026-08-09T12:00:00Z' }));
    installApi(createMockApi({
      adminListProviders: async () => [{ provider: 'OpenAI', hasApiKey: true, availableModels: ['gpt-main'], enabledModels: ['gpt-main'], modelPricing: [], updatedAt: '2026-08-09T10:00:00Z' }],
      adminRefreshProviderModels: async () => ({ provider: 'OpenAI', hasApiKey: true, availableModels: ['gpt-main'], enabledModels: ['gpt-main'], modelPricing: [], updatedAt: '2026-08-09T10:00:00Z' }),
      adminSaveProvider: saveProvider,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const statisticsKeys = [['admin', 'statistics', 'overview', '30d'], ['admin', 'statistics', 'heatmap', 'from', 'to']];
    statisticsKeys.forEach((key) => client.setQueryData(key, {}));
    renderSettings('/settings/providers', client);
    expect(await screen.findByText('Shared credentials, runtime endpoints, model allowlists, and monthly Statistics budgets per provider.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Providers' })).toHaveAttribute('href', '/settings/providers');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit OpenAI' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('API key')).toHaveValue('');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save provider' }));
    await waitFor(() => expect(saveProvider).toHaveBeenCalled());
    expect(saveProvider.mock.calls[0]?.[1]).not.toHaveProperty('apiKey');
    await waitFor(() => statisticsKeys.forEach((key) => expect(client.getQueryState(key)?.isInvalidated).toBe(true)));
  });

  it('shows origin-bound credential re-entry and does not refresh with an inert legacy key', async () => {
    const refreshProvider = vi.fn();
    installApi(createMockApi({
      adminListProviders: async () => [{
        provider: 'Claude',
        hasApiKey: false,
        apiKeyState: 'ReentryRequired',
        availableModels: ['claude-sonnet'],
        enabledModels: ['claude-sonnet'],
        modelPricing: [],
        updatedAt: '2026-08-09T10:00:00Z',
      }],
      adminRefreshProviderModels: refreshProvider,
    }));

    renderSettings('/settings/providers');
    expect(await screen.findByText('API key re-entry required')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Claude' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('alert')).toHaveTextContent('It is inert');
    expect(refreshProvider).not.toHaveBeenCalled();
  });

  it('labels LM Studio and warns before preserving a key on explicit HTTP', async () => {
    const record = {
      provider: 'LMStudio',
      hasApiKey: true,
      apiKeyState: 'Present' as const,
      availableModels: ['local-model'],
      enabledModels: ['local-model'],
      modelPricing: [],
      baseUrl: 'http://host.docker.internal:1234/v1',
      updatedAt: '2026-09-25T10:00:00Z',
    };
    installApi(createMockApi({
      adminListProviders: async () => [record],
      adminRefreshProviderModels: async () => record,
    }));

    renderSettings('/settings/providers');
    expect(await screen.findByText('LM Studio')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit LM Studio' }));
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByRole('combobox', { name: 'Provider type' })).toHaveValue('LM Studio');
    expect(within(dialog).getByRole('alert')).toHaveTextContent('API key over unencrypted HTTP');
    expect(within(dialog).getByRole('alert')).toHaveTextContent('both the provider allowlist');
  });

  it('shows provider deletion confirmation above the editor and only deletes after confirmation', async () => {
    const deleteProvider = vi.fn(async (provider: string) => ({ provider }));
    installApi(createMockApi({
      adminListProviders: async () => [{
        provider: 'OpenAI',
        hasApiKey: true,
        availableModels: ['gpt-main'],
        enabledModels: ['gpt-main'],
        modelPricing: [],
        updatedAt: '2026-08-09T10:00:00Z',
      }],
      adminRefreshProviderModels: async () => ({
        provider: 'OpenAI',
        hasApiKey: true,
        availableModels: ['gpt-main'],
        enabledModels: ['gpt-main'],
        modelPricing: [],
        updatedAt: '2026-08-09T10:00:00Z',
      }),
      adminDeleteProvider: deleteProvider,
    }));

    renderSettings('/settings/providers');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit OpenAI' }));
    const editor = await screen.findByRole('dialog', { name: 'Edit provider profile' });
    fireEvent.click(within(editor).getByRole('button', { name: 'Delete' }));

    const confirmation = await screen.findByRole('dialog', { name: 'Delete provider profile?' });
    expect(editor).toBeInTheDocument();
    const editorRoot = editor.closest('.mantine-Modal-root') as HTMLElement;
    const confirmationRoot = confirmation.closest('.mantine-Modal-root') as HTMLElement;
    expect(Number(confirmationRoot.style.getPropertyValue('--mb-z-index')))
      .toBeGreaterThan(Number(editorRoot.style.getPropertyValue('--mb-z-index')));

    fireEvent.click(within(confirmation).getByRole('button', { name: 'Cancel' }));
    expect(deleteProvider).not.toHaveBeenCalled();
    expect(editor).toBeInTheDocument();

    fireEvent.click(within(editor).getByRole('button', { name: 'Delete' }));
    const reopenedConfirmation = await screen.findByRole('dialog', { name: 'Delete provider profile?' });
    fireEvent.click(within(reopenedConfirmation).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleteProvider).toHaveBeenCalledOnce());
    expect(deleteProvider.mock.calls[0]?.[0]).toBe('OpenAI');
  });

  it('redirects the legacy external-tools settings link to integrations', async () => {
    installApi(createMockApi({
      adminGetSearchSettings: async () => ({ provider: 'Tavily', hasTavilyApiKey: true, tavilyApiKeyPreview: '******abcd', searchDepth: 'basic', maxResults: 5, includeAnswer: true }),
      adminListTools: async () => [], adminListMcpServers: async () => [],
    }));
    const view = renderSettings('/settings/external-tools');
    expect(await screen.findByLabelText('Tavily API key')).toHaveAttribute('placeholder', 'Leave blank to keep current key');
    expect(screen.queryByText('No configurable tools')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Integrations' }));
    expect(screen.getByText('Configure web search and MCP servers.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Integrations' })).toHaveAttribute('href', '/settings/integrations');
    view.unmount();
  });
});
