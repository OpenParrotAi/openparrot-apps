import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorView } from '@codemirror/view';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AgentEmailRouting } from '../admin/AgentEmailRouting';
import { AgentNetworkDiagram } from '../admin/AgentNetworkDiagram';
import { AgentDetailPage } from '../admin/AgentsPage';
import { ConfirmationProvider } from '../components/ConfirmationProvider';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { theme } from '../theme';
import type { Agent, EmailRoutingRule, JsonRecord, ProviderSettingsRecord } from '../types';

function providers(node: React.ReactNode, route = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const result = render(<MantineProvider theme={theme} defaultColorScheme="dark"><Notifications/><QueryClientProvider client={client}><ConfirmationProvider><MemoryRouter initialEntries={[route]}>{node}</MemoryRouter></ConfirmationProvider></QueryClientProvider></MantineProvider>);
  return { ...result, client };
}

afterEach(() => { cleanup(); installApi(tauriApi); vi.restoreAllMocks(); });

const agents: Agent[] = [
  { agentId: 'conrad', displayName: 'Conrad', description: 'Main agent', kind: 'UserAgent', provider: 'OpenRouter', model: 'gpt-main', delegationAllowlist: ['worker'] },
  { agentId: 'worker', displayName: 'Worker', description: 'Worker agent', kind: 'BackofficeAgent', provider: 'OpenRouter', model: 'gpt-worker', delegationAllowlist: [] },
];

describe('Tauri agent network', () => {
  it('renders delegation geometry, centers the orchestrator, exposes metadata, and moves edges while dragging', async () => {
    installApi(createMockApi({ fetchMedia: async () => ({ mediaType: 'image/png', base64Data: '', sizeBytes: 0 }) }));
    providers(<AgentNetworkDiagram agents={agents}/>);
    const diagram = screen.getByTestId('agent-network-diagram');
    Object.defineProperty(diagram, 'getBoundingClientRect', { value: () => ({ x: 0, y: 0, width: 560, height: 640, top: 0, left: 0, right: 560, bottom: 640, toJSON: () => ({}) }) });
    const conrad = screen.getByRole('link', { name: /Conrad, User Agent, OpenRouter, gpt-main/ });
    expect(conrad).toHaveAttribute('data-orchestrator', 'true');
    const edge = diagram.querySelector('[data-edge-key="conrad::worker"]')!;
    const initialX = edge.getAttribute('x1');
    fireEvent.mouseEnter(conrad);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('gpt-main');
    fireEvent.pointerDown(conrad, { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(conrad, { pointerId: 1, pointerType: 'mouse', clientX: 150, clientY: 125 });
    await waitFor(() => expect(edge.getAttribute('x1')).not.toBe(initialX));
  });
});

describe('Tauri agent editor', () => {
  it('uses structured fields and preserves the canonical payload and Telegram binding', async () => {
    const update = vi.fn(async (_id: string, body: JsonRecord): Promise<Agent> => ({ ...agents[0]!, ...body }));
    const saveMarkdown = vi.fn(async () => ({}));
    const saveBinding = vi.fn(async (agentId: string, channelId: string, enabled: boolean) => ({ agentId, channelId, enabled, channelKind: 'Telegram' as const }));
    installApi(createMockApi({
      adminGetAgent: async () => ({ ...agents[0]!, toolAllowlist: ['legacy_native_tool'], skillAllowlist: ['approval-skill'], delegationAllowlist: [], allowedToolRiskLevels: ['low'], maxToolIterations: 6 }),
      adminUpdateAgent: update,
      adminListAgents: async () => agents,
      adminListProviders: async () => [{ provider: 'OpenRouter', hasApiKey: true, availableModels: ['gpt-main'], enabledModels: ['gpt-main'] }],
      adminListTools: async () => [], listSkills: async () => ({ skills: [{ name: 'approval-skill', agentAllowance: 'AllowanceRequired' }] }),
      adminGetAgentMarkdown: async () => ({ markdown: '# Existing instructions' }),
      adminSaveAgentMarkdown: saveMarkdown,
      adminListTelegramChannels: async () => [{ channelId: 'telegram-main', displayName: 'Main bot', enabled: true, pollingEnabled: true, allowedUsers: [] }, { channelId: 'telegram-backup', displayName: 'Backup bot', enabled: true, pollingEnabled: false, allowedUsers: [] }],
      adminGetAgentTelegramBinding: async () => ({ agentId: 'conrad', channelKind: 'Telegram', channelId: 'telegram-main', enabled: true }),
      adminSaveAgentTelegramBinding: saveBinding, adminListEmailAccounts: async () => [],
      fetchMedia: async () => ({ mediaType: 'image/png', base64Data: '', sizeBytes: 0 }),
    }));
    const { client } = providers(<Routes><Route path="/agents/:agentId" element={<AgentDetailPage/>}/></Routes>, '/agents/conrad');
    const invalidateQueries = vi.spyOn(client, 'invalidateQueries');
    expect(await screen.findByDisplayValue('Conrad')).toBeInTheDocument();
    expect(screen.queryByText('Agent configuration JSON')).not.toBeInTheDocument();
    expect(screen.queryByText('legacy_native_tool')).not.toBeInTheDocument();
    const telegramProfile = screen.getByRole('combobox', { name: 'Telegram profile' });
    await waitFor(() => expect(telegramProfile).toHaveValue('Main bot'));
    fireEvent.click(screen.getByRole('option', { name: 'Backup bot', hidden: true }));
    fireEvent.click(screen.getByRole('switch', { name: 'Binding enabled' }));
    expect(screen.queryByRole('button', { name: 'Save assignment' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove assignment' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Instructions' }));
    expect(await screen.findByRole('radio', { name: 'Document' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Markdown' }));
    const instructionEditor = await screen.findByRole('textbox', { name: 'Markdown editor' });
    const editor = EditorView.findFromDOM(instructionEditor)!;
    act(() => editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: '# Updated instructions\n\nKeep the response concise.' } }));
    expect(screen.queryByRole('button', { name: 'Save instructions' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save agent' }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]?.[0]).toBe('conrad');
    expect(update.mock.calls[0]?.[1]).toMatchObject({ displayName: 'Conrad', secondaryProvider: null, secondaryModel: null, allowedToolRiskLevels: ['low'], skillAllowlist: ['approval-skill'], toolAllowlist: ['legacy_native_tool'] });
    expect(update.mock.calls[0]?.[1]).not.toHaveProperty('systemPrompt');
    await waitFor(() => expect(saveMarkdown).toHaveBeenCalledWith('conrad', '# Updated instructions\n\nKeep the response concise.'));
    await waitFor(() => expect(saveBinding).toHaveBeenCalledWith('conrad', 'telegram-backup', false));
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.agents });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.adminAgents });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.invocationCatalog() });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.delegationTargets() });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.adminAgentRuntime('conrad') });
    expect(screen.getByLabelText('Markdown view mode')).toHaveTextContent('DocumentMarkdown');
    expect(screen.getAllByText('Updated instructions').length).toBeGreaterThan(0);
  });

  it('saves an unassigned agent without creating a Telegram binding', async () => {
    const update = vi.fn(async (_id: string, body: JsonRecord): Promise<Agent> => ({ ...agents[0]!, ...body }));
    const saveMarkdown = vi.fn(async () => ({}));
    const saveBinding = vi.fn();
    installApi(createMockApi({
      adminGetAgent: async () => ({ ...agents[0]!, delegationAllowlist: [], allowedToolRiskLevels: ['low'] }),
      adminUpdateAgent: update,
      adminListAgents: async () => agents,
      adminListProviders: async () => [{ provider: 'OpenRouter', hasApiKey: true, availableModels: ['gpt-main'], enabledModels: ['gpt-main'] }],
      adminListTools: async () => [], listSkills: async () => ({ skills: [] }),
      adminGetAgentMarkdown: async () => ({ markdown: '' }),
      adminSaveAgentMarkdown: saveMarkdown,
      adminListTelegramChannels: async () => [{ channelId: 'telegram-main', displayName: 'Main bot', enabled: true, pollingEnabled: true, allowedUsers: [] }],
      adminGetAgentTelegramBinding: async () => null,
      adminSaveAgentTelegramBinding: saveBinding,
    }));
    providers(<Routes><Route path="/agents/:agentId" element={<AgentDetailPage/>}/></Routes>, '/agents/conrad');

    expect(await screen.findByDisplayValue('Conrad')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Telegram profile' })).toHaveValue(''));
    const bindingEnabled = await screen.findByRole('switch', { name: 'Binding enabled' });
    expect(bindingEnabled).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove assignment' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save agent' }));

    await waitFor(() => expect(update).toHaveBeenCalled());
    await waitFor(() => expect(saveMarkdown).toHaveBeenCalledWith('conrad', ''));
    expect(saveBinding).not.toHaveBeenCalled();
  });

  it('invalidates agent-dependent queries after deleting an agent', async () => {
    const remove = vi.fn(async () => ({}));
    installApi(createMockApi({
      adminGetAgent: async () => ({ ...agents[0]!, delegationAllowlist: [], allowedToolRiskLevels: ['low'] }),
      adminDeleteAgent: remove,
      adminListAgents: async () => agents,
      adminListProviders: async () => [{ provider: 'OpenRouter', hasApiKey: true, availableModels: ['gpt-main'], enabledModels: ['gpt-main'] }],
      adminListTools: async () => [],
      listSkills: async () => ({ skills: [] }),
      adminGetAgentMarkdown: async () => ({ markdown: '' }),
      adminListTelegramChannels: async () => [],
      adminGetAgentTelegramBinding: async () => null,
    }));
    const { client } = providers(<Routes><Route path="/agents/:agentId" element={<AgentDetailPage/>}/></Routes>, '/agents/conrad');
    const invalidateQueries = vi.spyOn(client, 'invalidateQueries');

    await screen.findByDisplayValue('Conrad');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete agent?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(remove).toHaveBeenCalledWith('conrad'));
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.agents });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.adminAgents });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.invocationCatalog() });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.delegationTargets() });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.adminAgentRuntime('conrad') });
  });

  it('keeps Telegram removal explicit and resets the assignment controls', async () => {
    const getBinding = vi.fn()
      .mockResolvedValueOnce({ agentId: 'conrad', channelKind: 'Telegram', channelId: 'telegram-main', enabled: false })
      .mockResolvedValue(null);
    const removeBinding = vi.fn(async () => ({}));
    installApi(createMockApi({
      adminGetAgent: async () => ({ ...agents[0]!, delegationAllowlist: [], allowedToolRiskLevels: ['low'] }),
      adminListAgents: async () => agents,
      adminListProviders: async () => [{ provider: 'OpenRouter', hasApiKey: true, availableModels: ['gpt-main'], enabledModels: ['gpt-main'] }],
      adminListTools: async () => [], listSkills: async () => ({ skills: [] }),
      adminGetAgentMarkdown: async () => ({ markdown: '' }),
      adminListTelegramChannels: async () => [{ channelId: 'telegram-main', displayName: 'Main bot', enabled: true, pollingEnabled: true, allowedUsers: [] }],
      adminGetAgentTelegramBinding: getBinding,
      adminDeleteAgentTelegramBinding: removeBinding,
    }));
    providers(<Routes><Route path="/agents/:agentId" element={<AgentDetailPage/>}/></Routes>, '/agents/conrad');

    const telegramProfile = await screen.findByRole('combobox', { name: 'Telegram profile' });
    await waitFor(() => expect(telegramProfile).toHaveValue('Main bot'));
    expect(screen.getByRole('switch', { name: 'Binding enabled' })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Remove assignment' }));

    await waitFor(() => expect(removeBinding).toHaveBeenCalledWith('conrad'));
    await waitFor(() => expect(getBinding).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(telegramProfile).toHaveValue(''));
    expect(screen.getByRole('switch', { name: 'Binding enabled' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Binding enabled' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove assignment' })).toBeDisabled();
  });

  it('saves new-agent instructions after creating the agent', async () => {
    const create = vi.fn(async (agentId: string, body: JsonRecord): Promise<Agent> => ({ agentId, ...body } as Agent));
    const saveMarkdown = vi.fn(async () => ({}));
    const saveBinding = vi.fn();
    installApi(createMockApi({
      adminCreateAgent: create,
      adminSaveAgentMarkdown: saveMarkdown,
      adminSaveAgentTelegramBinding: saveBinding,
      adminListProviders: async () => [{ provider: 'OpenRouter', hasApiKey: true, availableModels: ['gpt-main'], enabledModels: ['gpt-main'] }],
      adminListTools: async () => [], listSkills: async () => ({ skills: [] }),
    }));
    providers(<Routes><Route path="/agents/new" element={<AgentDetailPage/>}/><Route path="/agents/:agentId" element={<div>Saved agent</div>}/></Routes>, '/agents/new');

    expect(await screen.findByRole('heading', { name: 'Create Agent' })).toBeInTheDocument();
    expect(screen.getByText('Save the agent before assigning a Telegram profile.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New agent' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Creates useful drafts.' } });
    fireEvent.click(screen.getAllByRole('option', { name: 'OpenRouter', hidden: true })[0]!);
    fireEvent.click(screen.getAllByRole('option', { name: 'gpt-main', hidden: true })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'low' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Instructions' }));
    expect(await screen.findByRole('radio', { name: 'Document' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Markdown' }));
    const instructionEditor = await screen.findByRole('textbox', { name: 'Markdown editor' });
    const editor = EditorView.findFromDOM(instructionEditor)!;
    act(() => editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: '# New instructions' } }));

    fireEvent.click(screen.getByRole('button', { name: 'Save agent' }));
    await waitFor(() => expect(create).toHaveBeenCalledWith('new-agent', expect.objectContaining({ displayName: 'New agent' })));
    await waitFor(() => expect(saveMarkdown).toHaveBeenCalledWith('new-agent', '# New instructions'));
    expect(saveBinding).not.toHaveBeenCalled();
    expect(await screen.findByText('Saved agent')).toBeInTheDocument();
  });

  it('retries instruction persistence for a newly created agent without creating it twice', async () => {
    const create = vi.fn(async (agentId: string, body: JsonRecord): Promise<Agent> => ({ agentId, ...body } as Agent));
    const update = vi.fn(async (_agentId: string, body: JsonRecord): Promise<Agent> => ({ agentId: 'new-agent', ...body } as Agent));
    const saveMarkdown = vi.fn().mockRejectedValueOnce(new Error('Instructions could not be saved.')).mockResolvedValueOnce({});
    installApi(createMockApi({
      adminCreateAgent: create,
      adminUpdateAgent: update,
      adminSaveAgentMarkdown: saveMarkdown,
      adminListProviders: async () => [{ provider: 'OpenRouter', hasApiKey: true, availableModels: ['gpt-main'], enabledModels: ['gpt-main'] }],
      adminListTools: async () => [], listSkills: async () => ({ skills: [] }),
    }));
    providers(<Routes><Route path="/agents/new" element={<AgentDetailPage/>}/><Route path="/agents/:agentId" element={<div>Saved agent</div>}/></Routes>, '/agents/new');

    await screen.findByRole('heading', { name: 'Create Agent' });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New agent' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Creates useful drafts.' } });
    fireEvent.click(screen.getAllByRole('option', { name: 'OpenRouter', hidden: true })[0]!);
    fireEvent.click(screen.getAllByRole('option', { name: 'gpt-main', hidden: true })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'low' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Instructions' }));
    expect(await screen.findByRole('radio', { name: 'Document' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Markdown' }));
    const instructionEditor = await screen.findByRole('textbox', { name: 'Markdown editor' });
    const editor = EditorView.findFromDOM(instructionEditor)!;
    act(() => editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: '# Retry new-agent instructions' } }));

    fireEvent.click(screen.getByRole('button', { name: 'Save agent' }));
    await waitFor(() => expect(saveMarkdown).toHaveBeenCalledTimes(1));
    expect(EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Markdown editor' }))!.state.doc.toString()).toBe('# Retry new-agent instructions');
    fireEvent.click(screen.getByRole('button', { name: 'Save agent' }));

    await waitFor(() => expect(update).toHaveBeenCalledWith('new-agent', expect.objectContaining({ displayName: 'New agent' })));
    expect(create).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(saveMarkdown).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Saved agent')).toBeInTheDocument();
  });

  it('keeps instructions available when their save fails', async () => {
    const update = vi.fn(async (_id: string, body: JsonRecord): Promise<Agent> => ({ ...agents[0]!, ...body }));
    const saveMarkdown = vi.fn(async () => { throw new Error('Instructions could not be saved.'); });
    installApi(createMockApi({
      adminGetAgent: async () => ({ ...agents[0]!, delegationAllowlist: [], allowedToolRiskLevels: ['low'] }),
      adminUpdateAgent: update,
      adminSaveAgentMarkdown: saveMarkdown,
      adminGetAgentMarkdown: async () => ({ markdown: '# Existing instructions' }),
      adminListProviders: async () => [{ provider: 'OpenRouter', hasApiKey: true, availableModels: ['gpt-main'], enabledModels: ['gpt-main'] }],
      adminListTools: async () => [], listSkills: async () => ({ skills: [] }),
    }));
    providers(<Routes><Route path="/agents/:agentId" element={<AgentDetailPage/>}/></Routes>, '/agents/conrad');

    await screen.findByDisplayValue('Conrad');
    fireEvent.click(screen.getByRole('tab', { name: 'Instructions' }));
    expect(await screen.findByRole('radio', { name: 'Document' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Markdown' }));
    const instructionEditor = await screen.findByRole('textbox', { name: 'Markdown editor' });
    const editor = EditorView.findFromDOM(instructionEditor)!;
    act(() => editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: '# Retry these instructions' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Save agent' }));

    await waitFor(() => expect(update).toHaveBeenCalled());
    await waitFor(() => expect(saveMarkdown).toHaveBeenCalledWith('conrad', '# Retry these instructions'));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Markdown editor' }))!.state.doc.toString()).toBe('# Retry these instructions');
  });

  it('starts a new agent with blank selections and requires an explicit enabled model choice', async () => {
    installApi(createMockApi({
      adminListProviders: async () => [
        { provider: 'OpenAI', hasApiKey: false, availableModels: ['gpt-5.4-mini'], enabledModels: [], updatedAt: null },
        { provider: 'OpenRouter', hasApiKey: true, availableModels: ['catalog-only'], enabledModels: ['enabled-model'] },
      ],
    }));
    providers(<Routes><Route path="/agents/new" element={<AgentDetailPage/>}/></Routes>, '/agents/new');

    expect(await screen.findByRole('heading', { name: 'Create Agent' })).toBeInTheDocument();
    const providerInput = screen.getByRole('combobox', { name: 'Provider' });
    const modelInput = screen.getByRole('combobox', { name: 'Model' });
    expect(providerInput).toHaveValue('');
    expect(modelInput).toHaveValue('');
    expect(modelInput).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Secondary provider' })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Secondary model' })).toBeDisabled();

    const openRouterOption = screen.getAllByRole('option', { name: 'OpenRouter', hidden: true })[0]!;
    expect(openRouterOption).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'OpenAI', hidden: true })).not.toBeInTheDocument();
    fireEvent.click(openRouterOption);
    expect(providerInput).toHaveValue('OpenRouter');
    expect(modelInput).toHaveValue('');
    expect(modelInput).not.toBeDisabled();

    expect(screen.getByRole('option', { name: 'enabled-model', hidden: true })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'catalog-only', hidden: true })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'gpt-5.4-mini', hidden: true })).not.toBeInTheDocument();
  });

  it('hydrates and saves an optional secondary provider and enabled model', async () => {
    const update = vi.fn(async (_id: string, body: JsonRecord): Promise<Agent> => ({ ...agents[0]!, ...body }));
    installApi(createMockApi({
      adminGetAgent: async () => ({ ...agents[0]!, secondaryProvider: 'OpenAI', secondaryModel: 'gpt-backup', delegationAllowlist: [], allowedToolRiskLevels: ['low'] }),
      adminUpdateAgent: update,
      adminListAgents: async () => agents,
      adminListProviders: async () => [
        { provider: 'OpenRouter', hasApiKey: true, availableModels: ['gpt-main'], enabledModels: ['gpt-main'] },
        { provider: 'OpenAI', hasApiKey: true, availableModels: ['gpt-backup'], enabledModels: ['gpt-backup'] },
      ],
      adminListTools: async () => [], listSkills: async () => ({ skills: [] }),
      adminGetAgentMarkdown: async () => ({ markdown: '' }), adminSaveAgentMarkdown: async () => ({}),
      adminListTelegramChannels: async () => [], adminGetAgentTelegramBinding: async () => null,
    }));
    providers(<Routes><Route path="/agents/:agentId" element={<AgentDetailPage/>}/></Routes>, '/agents/conrad');

    expect(await screen.findByRole('combobox', { name: 'Secondary provider' })).toHaveValue('OpenAI');
    expect(screen.getByRole('combobox', { name: 'Secondary model' })).toHaveValue('gpt-backup');
    fireEvent.click(screen.getByRole('button', { name: 'Save agent' }));

    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]?.[1]).toMatchObject({ secondaryProvider: 'OpenAI', secondaryModel: 'gpt-backup' });
  });

  it('clears and warns about a stale stored secondary model without disturbing the primary pair', async () => {
    installApi(createMockApi({
      adminGetAgent: async () => ({ ...agents[0]!, secondaryProvider: 'OpenAI', secondaryModel: 'disabled-backup', allowedToolRiskLevels: ['low'] }),
      adminListProviders: async () => [
        { provider: 'OpenRouter', hasApiKey: true, availableModels: ['gpt-main'], enabledModels: ['gpt-main'] },
        { provider: 'OpenAI', hasApiKey: true, availableModels: ['disabled-backup'], enabledModels: ['enabled-backup'] },
      ],
    }));
    providers(<Routes><Route path="/agents/:agentId" element={<AgentDetailPage/>}/></Routes>, '/agents/conrad');

    expect(await screen.findByText('Stored secondary model is no longer enabled')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Provider' })).toHaveValue('OpenRouter');
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue('gpt-main');
    expect(screen.getByRole('combobox', { name: 'Secondary provider' })).toHaveValue('OpenAI');
    expect(screen.getByRole('combobox', { name: 'Secondary model' })).toHaveValue('');
  });

  it('clears an unconfigured stored provider and shows the former values without saving them', async () => {
    const update = vi.fn();
    installApi(createMockApi({
      adminGetAgent: async () => ({ ...agents[0]!, provider: 'OpenAI', model: 'gpt-5.4-mini', allowedToolRiskLevels: ['low'] }),
      adminUpdateAgent: update,
      adminListProviders: async () => [{ provider: 'OpenAI', hasApiKey: false, availableModels: ['gpt-5.4-mini'], enabledModels: [], baseUrl: null, updatedAt: null }],
    }));
    providers(<Routes><Route path="/agents/:agentId" element={<AgentDetailPage/>}/></Routes>, '/agents/conrad');

    expect(await screen.findByText('Stored provider is no longer configured')).toBeInTheDocument();
    expect(screen.getByText(/saved provider “OpenAI” and model “gpt-5.4-mini”/i)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Provider' })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Save agent' }));
    expect(await screen.findByText('Provider is required.')).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
  });

  it('retains a configured provider but clears and warns about a disabled stored model', async () => {
    installApi(createMockApi({
      adminGetAgent: async () => ({ ...agents[0]!, model: 'disabled-model', allowedToolRiskLevels: ['low'] }),
      adminListProviders: async () => [{ provider: 'OpenRouter', hasApiKey: true, availableModels: ['disabled-model'], enabledModels: ['enabled-model'] }],
    }));
    providers(<Routes><Route path="/agents/:agentId" element={<AgentDetailPage/>}/></Routes>, '/agents/conrad');

    expect(await screen.findByText('Stored model is no longer enabled')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Provider' })).toHaveValue('OpenRouter');
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue('');
    expect(screen.getByText(/saved model “disabled-model”/i)).toBeInTheDocument();
  });

  it.each(['agent first', 'providers first'])('hydrates a valid stored pair when %s', async (completionOrder) => {
    let resolveAgent!: (agent: Agent) => void;
    let resolveProviders!: (providers: ProviderSettingsRecord[]) => void;
    const agentPromise = new Promise<Agent>((resolve) => { resolveAgent = resolve; });
    const providerPromise = new Promise<ProviderSettingsRecord[]>((resolve) => { resolveProviders = resolve; });
    installApi(createMockApi({
      adminGetAgent: async () => agentPromise,
      adminListProviders: async () => providerPromise,
    }));
    providers(<Routes><Route path="/agents/:agentId" element={<AgentDetailPage/>}/></Routes>, '/agents/conrad');

    await act(async () => {
      if (completionOrder === 'agent first') resolveAgent({ ...agents[0]!, allowedToolRiskLevels: ['low'] });
      else resolveProviders([{ provider: 'OpenRouter', hasApiKey: true, availableModels: ['catalog-only'], enabledModels: ['gpt-main'] }]);
    });
    expect(screen.queryByRole('combobox', { name: 'Provider' })).not.toBeInTheDocument();

    await act(async () => {
      if (completionOrder === 'agent first') resolveProviders([{ provider: 'OpenRouter', hasApiKey: true, availableModels: ['catalog-only'], enabledModels: ['gpt-main'] }]);
      else resolveAgent({ ...agents[0]!, allowedToolRiskLevels: ['low'] });
    });
    expect(await screen.findByRole('combobox', { name: 'Provider' })).toHaveValue('OpenRouter');
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue('gpt-main');
    expect(screen.queryByText(/Stored .* no longer/i)).not.toBeInTheDocument();
  });
});

describe('agent email routing', () => {
  it('shows rules for all targets and creates a normalized rule for the current agent', async () => {
    const createRule = vi.fn(async (_accountId: string, body: JsonRecord): Promise<EmailRoutingRule> => ({
      ...body, ruleId: 'rule-new', accountId: 'mail-main', priority: Number(body.priority), targetAgentId: String(body.targetAgentId), enabled: Boolean(body.enabled),
    }));
    installApi(createMockApi({
      adminListEmailAccounts: async () => [{ accountId: 'mail-main', displayName: 'Main mailbox', fromAddress: 'team@example.com', enabled: true }],
      adminListEmailRules: async () => [{ ruleId: 'rule-other', accountId: 'mail-main', priority: 10, targetAgentId: 'worker', enabled: true, matchSubjectContains: 'urgent' }],
      adminCreateEmailRule: createRule,
    }));
    providers(<AgentEmailRouting currentAgentId="conrad" agents={agents}/>);
    expect(await screen.findByText('Worker')).toBeInTheDocument();
    expect(screen.getByText('subject~urgent')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New email routing rule' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save rule' }));
    await waitFor(() => expect(createRule).toHaveBeenCalled());
    expect(createRule.mock.calls[0]?.[0]).toBe('mail-main');
    expect(createRule.mock.calls[0]?.[1]).toMatchObject({ targetAgentId: 'conrad', priority: 100, matchFolder: null, matchFromContains: null, matchToContains: null, matchSubjectContains: null, enabled: true });
  });
});
