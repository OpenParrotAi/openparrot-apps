import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Accordion, MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { OperationsPage, buildRunStepsMarkdown, normalizeWorkflowPlan, summarizeRunContent } from '../admin/OperationsPage';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi, type OpenParrotApi } from '../lib/ipc';
import { theme } from '../theme';

afterEach(() => {
  cleanup();
  installApi(tauriApi);
});

const renderOperations = (plan: unknown, overrides: Partial<OpenParrotApi> = {}, initialEntry = '/operations?planId=plan-1') => {
  const adminGetRun = vi.fn(async (runId: string) => ({ runId, agentId: 'worker', userId: 'user-1', status: 'Failed' }));
  installApi(createMockApi({
    adminGetWorkflowPlan: async () => plan as never,
    adminListAgents: async () => [{ AgentId: 'worker', DisplayName: 'Worker' }],
    adminGetAgentRuntime: async () => ({}),
    adminListAgentRuns: async () => [{ runId: 'run-1', agentId: 'worker', status: 'Failed' }],
    adminGetRun,
    adminGetRunSteps: async () => [],
    adminListDeadLetters: async () => [],
    ...overrides,
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<MemoryRouter initialEntries={[initialEntry]}><MantineProvider theme={{ ...theme, components: { ...theme.components, Accordion: Accordion.extend({ defaultProps: { transitionDuration: 0 } }) } }} defaultColorScheme="dark" env="test"><Notifications /><QueryClientProvider client={client}><OperationsPage /></QueryClientProvider></MantineProvider></MemoryRouter>);
  return { adminGetRun };
};

describe('Operations run presentation', () => {
  it('normalizes whitespace and adds an ellipsis only beyond the word limit', () => {
    expect(summarizeRunContent('  one\n two   three  ')).toBe('one two three');
    const fiftyWords = Array.from({ length: 50 }, (_, index) => `word-${index + 1}`);
    expect(summarizeRunContent(fiftyWords.join(' '))).toBe(fiftyWords.join(' '));
    expect(summarizeRunContent([...fiftyWords, 'word-51'].join(' '))).toBe(`${fiftyWords.join(' ')}...`);
  });

  it('shows run steps as a single-open accordion that can be collapsed', async () => {
    renderOperations(null, {
      adminGetRun: async () => ({ runId: 'run-1', agentId: 'worker', userId: 'user-1', status: 'Completed', channel: 'App' }),
      adminGetRunSteps: async () => [
        { stepId: 'step-1', stepOrder: 1, stepType: 'ModelRequest', status: 'Succeeded', input: 'first input' },
        { stepId: 'step-2', stepOrder: 2, stepType: 'ToolCall', name: 'Search', status: 'Succeeded', output: 'second output' },
      ],
    }, '/operations?agentId=worker&runId=run-1');

    const firstStep = await screen.findByRole('button', { name: /1\. ModelRequest Succeeded/ });
    const secondStep = await screen.findByRole('button', { name: /2\. ToolCall — Search Succeeded/ });
    await waitFor(() => expect(firstStep).toHaveAttribute('aria-expanded', 'true'));
    expect(screen.getByText('first input')).toBeInTheDocument();

    fireEvent.click(secondStep);
    await waitFor(() => expect(secondStep).toHaveAttribute('aria-expanded', 'true'));
    expect(firstStep).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('first input')).not.toBeInTheDocument();
    expect(await screen.findByText('second output')).toBeVisible();

    fireEvent.click(secondStep);
    await waitFor(() => expect(secondStep).toHaveAttribute('aria-expanded', 'false'));
    await waitFor(() => expect(screen.queryByText('second output')).not.toBeInTheDocument());
  });

  it('copies the same Markdown content as the run-step export', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const run = { runId: 'run-1', agentId: 'worker', userId: 'user-1', status: 'Completed', channel: 'App' };
    const steps = [{ stepId: 'step-1', stepOrder: 1, stepType: 'ModelRequest', status: 'Succeeded', input: '{"topic":"copy"}' }];
    renderOperations(null, {
      adminGetRun: async () => run,
      adminGetRunSteps: async () => steps,
    }, '/operations?agentId=worker&runId=run-1');

    const copy = await screen.findByRole('button', { name: 'Copy run steps to clipboard' });
    await waitFor(() => expect(copy).toBeEnabled());
    fireEvent.click(copy);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(buildRunStepsMarkdown(run, steps, 'Worker')));
    expect(await screen.findByText('Run steps copied to clipboard.')).toBeInTheDocument();
  });
});

describe('Operations workflow failure navigation', () => {
  it('normalizes PascalCase workflow plan data', () => {
    expect(normalizeWorkflowPlan({ PlanId: 'plan-1', Status: 'Failed', Nodes: [{ NodeId: 'node-1', TargetAgentId: 'worker', Status: 'Failed', ChildRunId: 'run-1' }] })).toMatchObject({
      planId: 'plan-1', status: 'Failed', nodes: [{ nodeId: 'node-1', targetAgentId: 'worker', status: 'Failed', childRunId: 'run-1' }],
    });
  });

  it('automatically opens the only failed child run', async () => {
    const { adminGetRun } = renderOperations({ PlanId: 'plan-1', Status: 'Failed', FailureReason: 'One node failed.', Nodes: [{ NodeId: 'node-1', TargetAgentId: 'worker', Status: 'Failed', ChildRunId: 'run-1' }] });
    expect(await screen.findByText('Workflow run')).toBeInTheDocument();
    await waitFor(() => expect(adminGetRun).toHaveBeenCalledWith('run-1'));
    expect(await screen.findByText('Run run-1')).toBeInTheDocument();
  });

  it('uses a status-neutral heading for a completed workflow plan', async () => {
    renderOperations({ PlanId: 'plan-1', Status: 'Completed', Nodes: [{ NodeId: 'node-1', TargetAgentId: 'worker', Status: 'Completed' }] });
    expect(await screen.findByText('Workflow run')).toBeInTheDocument();
    expect(screen.queryByText('Workflow failure')).not.toBeInTheDocument();
  });

  it('keeps multiple failed child runs in a plan summary for explicit selection', async () => {
    const { adminGetRun } = renderOperations({ PlanId: 'plan-1', Status: 'Failed', Nodes: [
      { NodeId: 'node-1', TargetAgentId: 'worker', Status: 'Failed', ChildRunId: 'run-1' },
      { NodeId: 'node-2', TargetAgentId: 'worker-2', Status: 'Failed', ChildRunId: 'run-2' },
    ] });
    expect((await screen.findAllByRole('button', { name: /Open child run run-[12]/ })).length).toBe(2);
    expect(adminGetRun).not.toHaveBeenCalled();
  });

  it('shows skipped-only workflow details without inventing a run', async () => {
    renderOperations({ PlanId: 'plan-1', Status: 'Failed', Nodes: [{ NodeId: 'node-1', TargetAgentId: 'worker', Status: 'Skipped' }] });
    expect(await screen.findByText('This workflow has no inspectable child run. Its plan and node failure states are shown above.')).toBeInTheDocument();
  });
});
