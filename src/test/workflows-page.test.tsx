import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../auth/AuthContext';
import { WorkflowsPage } from '../pages/WorkflowsPage';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { theme } from '../theme';
import type { Agent, WorkflowTemplate } from '../types';
import { getLocalization, setLocalization } from '../localization/store';
import { act } from '@testing-library/react';

const authState = vi.hoisted(() => ({ role: 'User', userId: 'user-viewer' }));
vi.mock('../auth/AuthContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../auth/AuthContext')>();
  return { ...actual, useAuth: () => ({ session: { role: authState.role, userId: authState.userId } }) };
});

afterEach(() => {
  cleanup();
  installApi(tauriApi);
  authState.role = 'User';
  authState.userId = 'user-viewer';
  vi.restoreAllMocks();
  setLocalization({ ...getLocalization(), language: 'en' });
});

describe('WorkflowsPage creation', () => {
  it.each(['empty', 'pending', 'error'])('explains missing delegation approvals only for a successfully loaded empty allowlist (%s)', async (state) => {
    const template: WorkflowTemplate = { templateId: 'flow', name: 'Delegation guidance', ownerAgentId: 'owner', ownerUserId: 'user-viewer', nodes: [] };
    const delegationTargets = vi.fn(async () => {
      if (state === 'error') throw new Error('Unavailable');
      if (state === 'pending') return new Promise<Agent[]>(() => {});
      return [];
    });
    installApi(createMockApi({ listAgents: async () => [{ agentId: 'owner', displayName: 'Owner', kind: 'UserAgent' }], listWorkflows: async () => [template], delegationTargets }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<MantineProvider theme={theme}><QueryClientProvider client={client}><MemoryRouter><WorkflowsPage /></MemoryRouter></QueryClientProvider></MantineProvider>);
    await screen.findByDisplayValue('Delegation guidance');
    await waitFor(() => expect(delegationTargets).toHaveBeenCalled());
    const message = 'No other agent is approved for delegation by the selected owner agent. Add at least one other agent to its delegation allowlist or choose a different owner agent.';
    if (state === 'empty') {
      expect(await screen.findByText(message)).toBeInTheDocument();
      act(() => setLocalization({ ...getLocalization(), language: 'de' }));
      expect(screen.getByText('Für den ausgewählten Eigentümeragenten ist kein anderer Agent zur Delegation freigegeben. Weise ihm in seinen Delegationsfreigaben mindestens einen anderen Agenten zu oder wähle einen anderen Eigentümeragenten.')).toBeInTheDocument();
    } else expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  it.each(['empty', 'error', 'blocked'])('explains %s creation state and refreshes its prerequisites', async (state) => {
    let recovered = false;
    installApi(createMockApi({
      listAgents: async () => {
        if (!recovered && state === 'error') throw new Error('Agent service unavailable');
        return !recovered && state === 'empty'
          ? [{ agentId: 'worker', kind: 'BackofficeAgent' }]
          : [{ agentId: 'owner', kind: 'UserAgent' }];
      },
      listWorkflows: async () => [],
      listWorkflowRuns: async () => [],
      usageLimit: async () => ({ blocked: !recovered && state === 'blocked' }),
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<MantineProvider theme={theme}><Notifications /><QueryClientProvider client={client}><AuthProvider><MemoryRouter><WorkflowsPage /></MemoryRouter></AuthProvider></QueryClientProvider></MantineProvider>);
    const reason = state === 'error' ? 'Agent service unavailable'
      : state === 'blocked' ? 'Your usage limit has been reached. Workflow creation is currently unavailable.'
        : 'Assign a user agent to your user, then refresh this page to create a workflow.';
    expect(await screen.findByText(state === 'error' ? 'Something went wrong. Please try again.' : reason)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New workflow' })).toBeDisabled();
    if (state === 'error') expect(screen.queryByText(/Assign a user agent/)).not.toBeInTheDocument();

    recovered = true;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'New workflow' })).toBeEnabled());
    expect(screen.queryByText(reason)).not.toBeInTheDocument();
  });

  it('uses Creator and All users editability labels and applies them to workflow editing', async () => {
    const creatorOnly: WorkflowTemplate = {
      templateId: 'creator-only', ownerUserId: 'user-creator', ownerAgentId: 'owner', name: 'Creator workflow', description: '', finalNodeId: 'node-1',
      availability: 'Global', editability: 'User',
      nodes: [{ nodeId: 'node-1', targetAgentId: 'worker', task: 'Do work', dependsOn: [] }], layout: [{ nodeId: 'node-1', x: 180, y: 180 }],
    };
    const shared: WorkflowTemplate = {
      ...creatorOnly, templateId: 'shared', name: 'Shared workflow', availability: 'Global', editability: 'Global',
    };
    installApi(createMockApi({
      listAgents: async () => [{ agentId: 'owner', displayName: 'Owner', kind: 'UserAgent' }],
      listWorkflows: async () => [creatorOnly, shared],
      delegationTargets: async () => [{ agentId: 'worker', displayName: 'Worker' }],
      listWorkflowRuns: async () => [],
      usageLimit: async () => ({ blocked: false }),
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><AuthProvider><MemoryRouter><WorkflowsPage /></MemoryRouter></AuthProvider></QueryClientProvider></MantineProvider>);

    expect(await screen.findByDisplayValue('Creator workflow')).toBeDisabled();
    expect(screen.getAllByLabelText('Editability')[0]!).toHaveTextContent('Creator');
    expect(screen.getByRole('button', { name: 'Add node' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Delete workflow' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Shared workflow/i }));
    expect(await screen.findByDisplayValue('Shared workflow')).toBeEnabled();
    fireEvent.click(screen.getAllByLabelText('Editability')[0]!);
    expect(await screen.findByText('Creator')).toBeInTheDocument();
    expect(screen.getByText('All users')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add node' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Delete workflow' })).toBeInTheDocument();
  });

  it('preserves a workflow draft and blocks saving when its owner becomes ineligible', async () => {
    const template: WorkflowTemplate = {
      templateId: 'flow', ownerAgentId: 'owner', name: 'Type-sensitive workflow', description: 'Keep this draft', finalNodeId: 'node-1',
      nodes: [{ nodeId: 'node-1', targetAgentId: 'worker', task: 'Do work', dependsOn: [] }],
      layout: [{ nodeId: 'node-1', x: 180, y: 180 }],
    };
    let currentAgents: Agent[] = [
      { agentId: 'owner', displayName: 'Owner', kind: 'UserAgent' },
      { agentId: 'replacement', displayName: 'Replacement', kind: 'BackofficeAgent' },
    ];
    installApi(createMockApi({
      listAgents: async () => currentAgents,
      listWorkflows: async () => [template],
      delegationTargets: async () => [{ agentId: 'worker', displayName: 'Worker', kind: 'BackofficeAgent' }],
      listWorkflowRuns: async () => [],
      usageLimit: async () => ({ blocked: false }),
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><AuthProvider><MemoryRouter><WorkflowsPage /></MemoryRouter></AuthProvider></QueryClientProvider></MantineProvider>);
    expect(await screen.findByDisplayValue('Type-sensitive workflow')).toBeInTheDocument();

    currentAgents = [
      { agentId: 'owner', displayName: 'Owner', kind: 'BackofficeAgent' },
      { agentId: 'replacement', displayName: 'Replacement', kind: 'UserAgent' },
    ];
    await client.invalidateQueries({ queryKey: queryKeys.agents });

    expect(await screen.findByText('Select an assigned user agent as owner.')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Type-sensitive workflow')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save workflow' })).toBeDisabled();
  });

  it('keeps an intentional new draft mounted and saves it with its generated template id', async () => {
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('11111111-1111-4111-8111-111111111111');
    const existing: WorkflowTemplate = {
      templateId: 'existing', ownerUserId: 'user-1', ownerAgentId: 'owner', name: 'Existing workflow', description: 'Already saved', finalNodeId: 'old-node',
      nodes: [{ nodeId: 'old-node', targetAgentId: 'worker', task: 'Old task', dependsOn: [] }], layout: [{ nodeId: 'old-node', x: 160, y: 120 }],
    };
    let templates: WorkflowTemplate[] = [existing];
    const saveWorkflow = vi.fn(async (request: { templateId: string; body: Record<string, unknown> }) => {
      const saved = { ...request.body, templateId: request.templateId, ownerUserId: 'user-1' } as WorkflowTemplate;
      templates = [...templates, saved];
      return saved;
    });
    installApi(createMockApi({
      listAgents: async () => [{ agentId: 'owner', displayName: 'Owner', kind: 'UserAgent' }],
      listWorkflows: async () => templates,
      delegationTargets: async () => [{ agentId: 'worker', displayName: 'Worker', kind: 'BackofficeAgent' }],
      listWorkflowRuns: async () => [],
      usageLimit: async () => ({ blocked: false }),
      saveWorkflow,
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidateQueries = vi.spyOn(client, 'invalidateQueries');
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><AuthProvider><MemoryRouter><WorkflowsPage /></MemoryRouter></AuthProvider></QueryClientProvider></MantineProvider>);

    expect(await screen.findByDisplayValue('Existing workflow')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New workflow' }));
    expect(await screen.findByDisplayValue('New workflow')).toBeInTheDocument();

    await client.invalidateQueries({ queryKey: ['workflows'] });
    expect(screen.getByDisplayValue('New workflow')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Existing workflow')).not.toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: 'Add node' }));
    expect(await screen.findByTestId('workflow-node-node-1')).toBeInTheDocument();
    const dialog = await screen.findByRole('dialog', { name: 'Workflow node' });
    fireEvent.change(within(dialog).getByLabelText('Node name'), { target: { value: 'research' } });
    expect(within(dialog).getByText('nodes/research/outputs')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Task'), { target: { value: ' Prepare the result ' } });
    expect(within(dialog).getByRole('switch', { name: 'Workflow output node' })).toBeChecked();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save workflow' }));

    await waitFor(() => expect(saveWorkflow).toHaveBeenCalledOnce());
    expect(saveWorkflow).toHaveBeenCalledWith({
      templateId: '11111111-1111-4111-8111-111111111111',
      body: expect.objectContaining({
        ownerAgentId: 'owner', name: 'New workflow', outputNodeIds: ['research'],
        nodes: [expect.objectContaining({ nodeId: 'research', targetAgentId: 'worker', task: 'Prepare the result', dependsOn: null })],
      }),
    });
    expect(await screen.findByText('Workflow saved')).toBeInTheDocument();
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.invocationCatalog() });
  });

  it('invalidates chat selections after deletion but not when deletion is cancelled', async () => {
    const template: WorkflowTemplate = {
      templateId: 'flow', ownerAgentId: 'owner', name: 'Disposable workflow', description: '', finalNodeId: 'node-1',
      nodes: [{ nodeId: 'node-1', targetAgentId: 'worker', task: 'Do work', dependsOn: [] }],
      layout: [{ nodeId: 'node-1', x: 180, y: 180 }],
    };
    const deleteWorkflow = vi.fn(async () => ({}));
    const workflowDeletionImpact = vi.fn(async () => ({ resourceType: 'workflow', resourceId: 'flow', references: [], hiddenReferenceCount: 0, totalReferenceCount: 0 }));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    installApi(createMockApi({
      listAgents: async () => [{ agentId: 'owner', displayName: 'Owner', kind: 'UserAgent' }],
      listWorkflows: async () => [template],
      delegationTargets: async () => [{ agentId: 'worker', displayName: 'Worker' }],
      listWorkflowRuns: async () => [],
      usageLimit: async () => ({ blocked: false }),
      deleteWorkflow,
      workflowDeletionImpact,
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidateQueries = vi.spyOn(client, 'invalidateQueries');
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><AuthProvider><MemoryRouter><WorkflowsPage /></MemoryRouter></AuthProvider></QueryClientProvider></MantineProvider>);
    const deleteButton = await screen.findByRole('button', { name: 'Delete workflow' });

    fireEvent.click(deleteButton);
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(deleteWorkflow).not.toHaveBeenCalled();
    expect(invalidateQueries).not.toHaveBeenCalledWith({ queryKey: queryKeys.invocationCatalog() });

    fireEvent.click(deleteButton);
    await waitFor(() => expect(deleteWorkflow).toHaveBeenCalledWith('flow'));
    expect(workflowDeletionImpact).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.invocationCatalog() }));
  });

  it('renders existing nodes and creates an SVG dependency in connection mode', async () => {
    const template: WorkflowTemplate = {
      templateId: 'flow', ownerAgentId: 'owner', name: 'Visible flow', description: '', finalNodeId: 'node-2',
      nodes: [
        { nodeId: 'node-1', targetAgentId: 'worker', task: 'Research', dependsOn: [] },
        { nodeId: 'node-2', targetAgentId: 'reviewer', task: 'Review', dependsOn: [] },
      ],
      layout: [{ nodeId: 'node-1', x: 180, y: 180 }, { nodeId: 'node-2', x: 520, y: 180 }],
    };
    installApi(createMockApi({
      listAgents: async () => [{ agentId: 'owner', displayName: 'Owner', kind: 'UserAgent' }],
      listWorkflows: async () => [template],
      delegationTargets: async () => [{ agentId: 'worker', displayName: 'Worker' }, { agentId: 'reviewer', displayName: 'Reviewer' }],
      listWorkflowRuns: async () => [],
      usageLimit: async () => ({ blocked: false }),
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><AuthProvider><MemoryRouter><WorkflowsPage /></MemoryRouter></AuthProvider></QueryClientProvider></MantineProvider>);

    const first = await screen.findByTestId('workflow-node-node-1');
    const second = screen.getByTestId('workflow-node-node-2');
    expect(screen.getByTestId('workflow-canvas')).toHaveStyle({ '--op-workflow-canvas-height': 'max(520px, calc(100dvh - 160px))' });
    expect(first).toHaveStyle({ left: '198px', top: '180px' });
    fireEvent.click(screen.getByRole('button', { name: 'Connect node node-1' }));
    expect(screen.getByText('Click another node to create the dependency.')).toBeInTheDocument();
    fireEvent.click(second);
    expect(await screen.findByTestId('workflow-connector-node-1-node-2')).toHaveAttribute('marker-end', 'url(#workflow-arrowhead)');
    const removeConnection = screen.getByRole('button', { name: 'Remove connection node-1 to node-2' });
    expect(removeConnection).toHaveStyle({ left: '368px', top: '180px' });

    Object.defineProperty(screen.getByTestId('workflow-canvas'), 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, right: 760, bottom: 440, width: 760, height: 440, x: 0, y: 0, toJSON: () => ({}) }) });
    fireEvent.pointerDown(first, { button: 0, clientX: 180, clientY: 180 });
    fireEvent.pointerMove(window, { clientX: 320, clientY: 260 });
    fireEvent.pointerUp(window);
    await waitFor(() => expect(first).toHaveStyle({ left: '338px', top: '260px' }));
    expect(removeConnection).toHaveStyle({ left: '438px', top: '220px' });
  });

  it('rejects duplicate names and atomically renames graph, final-node, and layout references', async () => {
    const template: WorkflowTemplate = {
      templateId: 'flow', ownerAgentId: 'owner', name: 'Named flow', description: '', finalNodeId: 'node-2',
      nodes: [
        { nodeId: 'node-1', targetAgentId: 'worker', task: 'Research', dependsOn: [] },
        { nodeId: 'node-2', targetAgentId: 'reviewer', task: 'Review', dependsOn: ['node-1'] },
      ],
      layout: [{ nodeId: 'node-1', x: 180, y: 180 }, { nodeId: 'node-2', x: 520, y: 180 }],
    };
    const saveWorkflow = vi.fn(async (request: { templateId: string; body: Record<string, unknown> }) => ({ ...request.body, templateId: request.templateId }));
    installApi(createMockApi({
      listAgents: async () => [{ agentId: 'owner', displayName: 'Owner', kind: 'UserAgent' }],
      listWorkflows: async () => [template],
      delegationTargets: async () => [{ agentId: 'worker', displayName: 'Worker' }, { agentId: 'reviewer', displayName: 'Reviewer' }],
      listWorkflowRuns: async () => [],
      usageLimit: async () => ({ blocked: false }),
      saveWorkflow,
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><AuthProvider><MemoryRouter><WorkflowsPage /></MemoryRouter></AuthProvider></QueryClientProvider></MantineProvider>);

    expect(await screen.findByTestId('workflow-connector-node-1-node-2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit node node-1' }));
    let dialog = await screen.findByRole('dialog', { name: 'Workflow node' });
    fireEvent.change(within(dialog).getByLabelText('Node name'), { target: { value: 'node-2' } });
    expect(within(dialog).getByText('Node names must be unique (case-insensitive).')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Done' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Node name'), { target: { value: 'research' } });
    expect(within(dialog).getByText('nodes/research/outputs')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));

    expect(await screen.findByTestId('workflow-connector-research-node-2')).toBeInTheDocument();
    expect(screen.getByTestId('workflow-node-research')).toHaveTextContent('research');
    fireEvent.click(screen.getByRole('button', { name: 'Edit node node-2' }));
    dialog = await screen.findByRole('dialog', { name: 'Workflow node' });
    expect(within(dialog).getByText('Depends on: research')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Node name'), { target: { value: 'summary' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));

    expect(await screen.findByTestId('workflow-connector-research-summary')).toBeInTheDocument();
    expect(screen.getByTestId('workflow-node-summary')).toHaveTextContent('Output');
    fireEvent.click(screen.getByRole('button', { name: 'Save workflow' }));
    await waitFor(() => expect(saveWorkflow).toHaveBeenCalledOnce());
    expect(saveWorkflow).toHaveBeenCalledWith({
      templateId: 'flow',
      body: expect.objectContaining({
        outputNodeIds: ['summary'],
        nodes: [
          expect.objectContaining({ nodeId: 'research', dependsOn: null }),
          expect.objectContaining({ nodeId: 'summary', dependsOn: ['research'] }),
        ],
        layout: [
          expect.objectContaining({ nodeId: 'research' }),
          expect.objectContaining({ nodeId: 'summary' }),
        ],
      }),
    });
  });

  it('removes only the selected dependency and persists the updated workflow', async () => {
    const template: WorkflowTemplate = {
      templateId: 'flow', ownerAgentId: 'owner', name: 'Editable flow', description: '', finalNodeId: 'node-3',
      nodes: [
        { nodeId: 'node-1', targetAgentId: 'worker', task: 'Research', dependsOn: [] },
        { nodeId: 'node-2', targetAgentId: 'reviewer', task: 'Review', dependsOn: ['node-1'] },
        { nodeId: 'node-3', targetAgentId: 'publisher', task: 'Publish', dependsOn: ['node-1'] },
      ],
      layout: [{ nodeId: 'node-1', x: 198, y: 180 }, { nodeId: 'node-2', x: 538, y: 180 }, { nodeId: 'node-3', x: 538, y: 380 }],
    };
    const saveWorkflow = vi.fn(async (request: { templateId: string; body: Record<string, unknown> }) => ({ ...request.body, templateId: request.templateId }));
    installApi(createMockApi({
      listAgents: async () => [{ agentId: 'owner', displayName: 'Owner', kind: 'UserAgent' }],
      listWorkflows: async () => [template],
      delegationTargets: async () => [
        { agentId: 'worker', displayName: 'Worker' },
        { agentId: 'reviewer', displayName: 'Reviewer' },
        { agentId: 'publisher', displayName: 'Publisher' },
      ],
      listWorkflowRuns: async () => [],
      usageLimit: async () => ({ blocked: false }),
      saveWorkflow,
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><AuthProvider><MemoryRouter><WorkflowsPage /></MemoryRouter></AuthProvider></QueryClientProvider></MantineProvider>);

    expect(await screen.findByTestId('workflow-connector-node-1-node-2')).toBeInTheDocument();
    expect(screen.getByTestId('workflow-connector-node-1-node-3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove connection node-1 to node-2' }));
    expect(screen.queryByTestId('workflow-connector-node-1-node-2')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflow-connector-node-1-node-3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save workflow' }));

    await waitFor(() => expect(saveWorkflow).toHaveBeenCalledOnce());
    expect(saveWorkflow).toHaveBeenCalledWith(expect.objectContaining({
      templateId: 'flow',
      body: expect.objectContaining({
        nodes: expect.arrayContaining([
          expect.objectContaining({ nodeId: 'node-2', dependsOn: null }),
          expect.objectContaining({ nodeId: 'node-3', dependsOn: ['node-1'] }),
        ]),
      }),
    }));
  });

  it('shows the empty recent-run state only after a successful response', async () => {
    const template: WorkflowTemplate = {
      templateId: 'flow', ownerAgentId: 'owner', name: 'Empty history', description: '', finalNodeId: 'node-1',
      nodes: [{ nodeId: 'node-1', targetAgentId: 'worker', task: 'Do work', dependsOn: [] }],
      layout: [{ nodeId: 'node-1', x: 180, y: 180 }],
    };
    installApi(createMockApi({
      listAgents: async () => [{ agentId: 'owner', displayName: 'Owner', kind: 'UserAgent' }],
      listWorkflows: async () => [template],
      delegationTargets: async () => [{ agentId: 'worker', displayName: 'Worker' }],
      listWorkflowRuns: async () => [],
      usageLimit: async () => ({ blocked: false }),
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><AuthProvider><MemoryRouter><WorkflowsPage /></MemoryRouter></AuthProvider></QueryClientProvider></MantineProvider>);

    expect(await screen.findByText('No runs yet.')).toBeInTheDocument();
    expect(screen.queryByText('Recent runs unavailable')).not.toBeInTheDocument();
  });

  it('links recent runs to operation details for admins only', async () => {
    const template: WorkflowTemplate = {
      templateId: 'flow', ownerAgentId: 'owner', name: 'Run history', description: '', finalNodeId: 'node-1',
      nodes: [{ nodeId: 'node-1', targetAgentId: 'worker', task: 'Do work', dependsOn: [] }],
      layout: [{ nodeId: 'node-1', x: 180, y: 180 }],
    };
    installApi(createMockApi({
      listAgents: async () => [{ agentId: 'owner', displayName: 'Owner', kind: 'UserAgent' }],
      listWorkflows: async () => [template],
      delegationTargets: async () => [{ agentId: 'worker', displayName: 'Worker' }],
      listWorkflowRuns: async () => [{ planId: 'plan/with space', status: 'Completed', nodes: [] }],
      usageLimit: async () => ({ blocked: false }),
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const renderPage = () => <MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><AuthProvider><MemoryRouter><WorkflowsPage /></MemoryRouter></AuthProvider></QueryClientProvider></MantineProvider>;
    const view = render(renderPage());

    expect(await screen.findByText('Run plan/wit')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Run details' })).not.toBeInTheDocument();

    authState.role = 'Admin';
    view.rerender(renderPage());
    expect(await screen.findByRole('link', { name: 'Run details' })).toHaveAttribute('href', '/operations?planId=plan%2Fwith%20space');
  });

  it('keeps the editor usable and retries a failed recent-run request', async () => {
    const template: WorkflowTemplate = {
      templateId: 'flow', ownerAgentId: 'owner', name: 'Retry history', description: '', finalNodeId: 'node-1',
      nodes: [{ nodeId: 'node-1', targetAgentId: 'worker', task: 'Do work', dependsOn: [] }],
      layout: [{ nodeId: 'node-1', x: 180, y: 180 }],
    };
    let fail = true;
    const listWorkflowRuns = vi.fn(async () => {
      if (fail) throw new Error('Internal Server Error');
      return [];
    });
    installApi(createMockApi({
      listAgents: async () => [{ agentId: 'owner', displayName: 'Owner', kind: 'UserAgent' }],
      listWorkflows: async () => [template],
      delegationTargets: async () => [{ agentId: 'worker', displayName: 'Worker' }],
      listWorkflowRuns,
      usageLimit: async () => ({ blocked: false }),
      fetchMedia: async () => ({}),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><AuthProvider><MemoryRouter><WorkflowsPage /></MemoryRouter></AuthProvider></QueryClientProvider></MantineProvider>);

    expect(await screen.findByText('Recent runs unavailable')).toBeInTheDocument();
    expect(screen.getByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.queryByText('No runs yet.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run workflow' })).toBeEnabled();

    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No runs yet.')).toBeInTheDocument();
    expect(screen.queryByText('Recent runs unavailable')).not.toBeInTheDocument();
    expect(listWorkflowRuns).toHaveBeenCalledTimes(2);
  });
});
