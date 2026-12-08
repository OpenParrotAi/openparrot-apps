import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorView } from '@codemirror/view';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AuthProvider } from '../auth/AuthContext';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi, type OpenParrotApi } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { JobsPage } from '../pages/JobsPage';
import { theme } from '../theme';

const job = {
  jobId: 'daily-news', agentId: 'agent-1', name: 'Daily News', description: 'Prepare the news.', enabled: true,
  schedule: '0 9 * * *', message: '# Existing request', executionMode: 'Message', timeZone: 'Europe/Berlin', updatedAt: '2026-08-08T09:00:00Z',
};

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}{location.search}</span>;
}

function renderJobs(overrides: Partial<OpenParrotApi> = {}, initialEntry = '/jobs', mobileSurface = false) {
  installApi(createMockApi({
    listAgents: async () => [{ agentId: 'agent-1', displayName: 'Researcher', kind: 'UserAgent' }],
    listJobs: async () => [job],
    listWorkflows: async () => [],
    invocationCatalog: async () => ({ skills: [], workflows: [] }),
    usageLimit: async () => ({ blocked: false }),
    fetchMedia: async () => ({}),
    ...overrides,
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const result = render(<MemoryRouter initialEntries={[initialEntry]}><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><AuthProvider><JobsPage mobileSurface={mobileSurface} /><LocationProbe /></AuthProvider></QueryClientProvider></MantineProvider></MemoryRouter>);
  return { ...result, client };
}

afterEach(() => {
  cleanup();
  installApi(tauriApi);
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('JobsPage presentation and editing', () => {
  it.each([
    { mobileSurface: false, editing: false, executionMode: 'Message' },
    { mobileSurface: true, editing: false, executionMode: 'Message' },
    { mobileSurface: false, editing: true, executionMode: 'Message' },
    { mobileSurface: true, editing: true, executionMode: 'Message' },
    { mobileSurface: false, editing: false, executionMode: 'DelegationTemplate' },
    { mobileSurface: true, editing: false, executionMode: 'DelegationTemplate' },
    { mobileSurface: false, editing: true, executionMode: 'DelegationTemplate' },
    { mobileSurface: true, editing: true, executionMode: 'DelegationTemplate' },
  ])('requires a description before saving (mobile=$mobileSurface, editing=$editing, mode=$executionMode)', async ({ mobileSurface, editing, executionMode }) => {
    const saveJob = vi.fn(async () => ({}));
    renderJobs({
      saveJob,
      listJobs: async () => [{ ...job, executionMode, delegationTemplateId: executionMode === 'DelegationTemplate' ? 'news-workflow' : null }],
      invocationCatalog: async () => ({ skills: [], workflows: [{ templateId: 'news-workflow', name: 'News workflow' }] }),
    }, '/jobs', mobileSurface);

    await screen.findByText('Daily News');
    fireEvent.click(screen.getByRole('button', { name: editing ? 'Edit Daily News' : 'New job' }));
    const dialog = await screen.findByRole('dialog', { name: editing ? 'Edit job' : 'Create job' });
    if (!editing) {
      fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Daily News' } });
      if (executionMode === 'DelegationTemplate') {
        fireEvent.click(within(dialog).getByText('Workflow'));
        fireEvent.click(await screen.findByRole('option', { name: 'News workflow', hidden: true }));
      } else {
        fireEvent.click(screen.getByRole('radio', { name: 'Markdown' }));
        const editor = EditorView.findFromDOM(within(dialog).getByRole('textbox', { name: 'Job message Markdown editor' }));
        act(() => editor!.dispatch({ changes: { from: 0, insert: '/security-news' } }));
      }
    }

    const description = within(dialog).getByRole('textbox', { name: /Description/ });
    const saveButton = within(dialog).getByRole('button', { name: editing ? 'Save changes' : 'Create job' });
    expect(description).toBeRequired();
    for (const value of ['', '   ']) {
      fireEvent.change(description, { target: { value } });
      await waitFor(() => expect(within(dialog).getByText('Description is required.')).toBeVisible());
      expect(description).toHaveAttribute('aria-invalid', 'true');
      expect(description).toHaveAccessibleDescription('Description is required.');
      expect(saveButton).toBeDisabled();
      fireEvent.click(saveButton);
      expect(saveJob).not.toHaveBeenCalled();
    }

    fireEvent.change(description, { target: { value: '  Prepare security news.  ' } });
    expect(within(dialog).queryByText('Description is required.')).not.toBeInTheDocument();
    await waitFor(() => expect(saveButton).toBeEnabled());
    fireEvent.click(saveButton);
    await waitFor(() => expect(saveJob).toHaveBeenCalledWith('user-1', 'agent-1', {
      id: 'daily-news', body: expect.objectContaining({ description: 'Prepare security news.', executionMode }),
    }));
  });

  it('saves the reported daily security news job after its missing description is filled in', async () => {
    const saveJob = vi.fn(async () => ({}));
    renderJobs({
      saveJob,
      listAgents: async () => [{ agentId: 'conrad', displayName: 'Conrad', kind: 'UserAgent' }],
      invocationCatalog: async () => ({ skills: [{ name: 'security-news', skillType: 'UserSkill' }], workflows: [] }),
    }, '/jobs?createFromSkill=security-news');

    const dialog = await screen.findByRole('dialog', { name: 'Create job' });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Daily Security News' } });
    fireEvent.click(within(dialog).getByLabelText('Hour'));
    fireEvent.click(within(screen.getByRole('listbox', { name: 'Hour', hidden: true })).getByRole('option', { name: '08', hidden: true }));
    const timeZone = within(dialog).getByLabelText('Time zone');
    if ((timeZone as HTMLInputElement).value !== 'Europe/Berlin') {
      fireEvent.click(timeZone);
      fireEvent.click(screen.getByRole('option', { name: 'Europe/Berlin', hidden: true }));
    }
    const createButton = within(dialog).getByRole('button', { name: 'Create job' });
    expect(createButton).toBeDisabled();
    expect(saveJob).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByRole('textbox', { name: /Description/ }), { target: { value: '  Tägliche Sicherheitsnachrichten zusammenstellen  ' } });
    await waitFor(() => expect(createButton).toBeEnabled());
    fireEvent.click(createButton);
    await waitFor(() => expect(saveJob).toHaveBeenCalledWith('user-1', 'conrad', {
      id: 'daily-security-news',
      body: {
        jobId: 'daily-security-news', name: 'Daily Security News', description: 'Tägliche Sicherheitsnachrichten zusammenstellen',
        schedule: '0 8 * * *', message: '/security-news', enabled: true, timeZone: 'Europe/Berlin',
        creatorUserId: 'user-1', executionMode: 'Message', delegationTemplateId: null,
      },
    }));
  });

  it.each(['empty', 'error', 'blocked'])('explains %s creation state and refreshes its prerequisites', async (state) => {
    let recovered = false;
    renderJobs({
      listAgents: async () => {
        if (!recovered && state === 'error') throw new Error('Agent service unavailable');
        return !recovered && state === 'empty' ? [] : [{ agentId: 'agent-1', kind: 'UserAgent' }];
      },
      usageLimit: async () => ({ blocked: !recovered && state === 'blocked' }),
    });
    const reason = state === 'error' ? 'Agent service unavailable'
      : state === 'blocked' ? 'Your usage limit has been reached. Job creation is currently unavailable.'
        : 'Assign a user agent to the selected user, then refresh this page to create a job.';
    expect(await screen.findByText(state === 'error' ? 'Something went wrong. Please try again.' : reason)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New job' })).toBeDisabled();
    if (state === 'error') expect(screen.queryByText(/Assign a user agent/)).not.toBeInTheDocument();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh' })).not.toHaveAttribute('data-loading'));
    recovered = true;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'New job' })).toBeEnabled());
    expect(screen.queryByText(reason)).not.toBeInTheDocument();
  });

  it('uses the width-safe mobile list instead of the wide desktop table', async () => {
    renderJobs({}, '/jobs', true);

    const list = await screen.findByTestId('mobile-jobs-list');
    expect(within(list).queryByRole('table')).not.toBeInTheDocument();
    expect(document.querySelector('.mantine-TableScrollContainer-root')).not.toBeInTheDocument();
  });

  it('checks live references before deleting and includes them in confirmation', async () => {
    const deleteJob = vi.fn(async () => ({}));
    const jobDeletionImpact = vi.fn(async () => ({
      resourceType: 'job', resourceId: 'agent-1:daily-news', hiddenReferenceCount: 1, totalReferenceCount: 2,
      references: [{ kind: 'futureReference', resourceId: 'consumer-1', displayName: 'Dependent configuration' }],
    }));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderJobs({ deleteJob, jobDeletionImpact });

    fireEvent.click(await screen.findByRole('button', { name: 'Delete Daily News' }));

    await waitFor(() => expect(jobDeletionImpact).toHaveBeenCalledWith('agent-1', 'daily-news'));
    await waitFor(() => expect(deleteJob).toHaveBeenCalledWith('user-1', 'agent-1', 'daily-news'));
    expect(confirm.mock.calls[0]?.[0]).toContain('Dependent configuration');
    expect(confirm.mock.calls[0]?.[0]).toContain('1 additional reference');
  });

  it('allows deletion after a failed live-reference check', async () => {
    const deleteJob = vi.fn(async () => ({}));
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderJobs({
      deleteJob,
      jobDeletionImpact: async () => { throw new Error('Unavailable'); },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Delete Daily News' }));

    await waitFor(() => expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('References could not be checked')));
    await waitFor(() => expect(deleteJob).toHaveBeenCalledWith('user-1', 'agent-1', 'daily-news'));
  });

  it('clears and blocks a draft when its agent becomes a backend agent', async () => {
    let currentAgents = [{ agentId: 'agent-1', displayName: 'Researcher', kind: 'UserAgent' }];
    const { client } = renderJobs({ listAgents: async () => currentAgents });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Daily News' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit job' });
    const agentSelect = within(dialog).getByRole('combobox', { name: 'Agent' });
    expect(agentSelect).toHaveValue('Researcher');

    currentAgents = [{ agentId: 'agent-1', displayName: 'Researcher', kind: 'BackofficeAgent' }];
    await client.invalidateQueries({ queryKey: queryKeys.agents });

    await waitFor(() => expect(agentSelect).toHaveValue(''));
    expect(within(dialog).getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });

  it('ignores a stale admin user scope for non-admin job requests', async () => {
    localStorage.setItem('openparrot-admin-user-scope', JSON.stringify('another-user'));
    const listJobs = vi.fn(async () => [job]);
    const adminListUsers = vi.fn(async () => { throw new Error('Admin APIs must not be called.'); });
    const adminGetUserAssignments = vi.fn(async () => { throw new Error('Admin APIs must not be called.'); });

    renderJobs({ listJobs, adminListUsers, adminGetUserAssignments });

    expect(await screen.findByText('Daily News')).toBeInTheDocument();
    await waitFor(() => expect(listJobs).toHaveBeenCalledWith({ userId: 'user-1' }));
    expect(listJobs).not.toHaveBeenCalledWith(expect.objectContaining({ userId: 'another-user' }));
    expect(adminListUsers).not.toHaveBeenCalled();
    expect(adminGetUserAssignments).not.toHaveBeenCalled();
    await waitFor(() => expect(localStorage.getItem('openparrot-admin-user-scope')).toBe(JSON.stringify('user-1')));
  });

  it('hides identifiers and raw cron, orders time controls, and saves Markdown messages', async () => {
    const saveJob = vi.fn(async () => ({}));
    renderJobs({ saveJob });
    expect(await screen.findByText('Daily News')).toBeInTheDocument();
    expect(screen.getByText('Daily at 09:00 AM')).toBeInTheDocument();
    expect(screen.queryByText('daily-news')).not.toBeInTheDocument();
    expect(screen.queryByText('0 9 * * *')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Daily News' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit job' });
    const hour = within(dialog).getByLabelText('Hour');
    const minute = within(dialog).getByLabelText('Minute');
    expect(hour.compareDocumentPosition(minute) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(dialog).getByRole('radiogroup', { name: 'Markdown view mode' })).toBeInTheDocument();
    expect(await within(dialog).findByRole('textbox', { name: 'Job message Markdown editor' })).toHaveTextContent('Existing request');

    fireEvent.click(screen.getByRole('radio', { name: 'Markdown' }));
    expect(within(dialog).getByRole('textbox', { name: 'Job message Markdown editor' })).toBeInTheDocument();
    const editor = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Job message Markdown editor' }));
    act(() => editor!.dispatch({ changes: { from: 0, to: editor!.state.doc.length, insert: '# Updated request\n\nSummarize today.' } }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(saveJob).toHaveBeenCalledWith('user-1', 'agent-1', {
      id: 'daily-news',
      body: expect.objectContaining({
        jobId: 'daily-news',
        schedule: '0 9 * * *',
        message: '# Updated request\n\nSummarize today.',
      }),
    }));
  });

  it('shows invocation-catalog failures in the workflow editor', async () => {
    renderJobs({
      invocationCatalog: async () => { throw new Error('Catalog unavailable'); },
      listWorkflows: async () => { throw new Error('Workflows unavailable'); },
    });
    await screen.findByText('Daily News');

    fireEvent.click(screen.getByRole('button', { name: 'New job' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create job' });
    fireEvent.click(within(dialog).getByText('Workflow'));

    expect(await within(dialog).findByText('Workflows could not be loaded')).toBeInTheDocument();
    expect(within(dialog).getByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(within(dialog).getByRole('combobox', { name: 'Workflow' })).toBeDisabled();
  });

  it('consumes a skill route, prefills its invocation, and saves a compatible job', async () => {
    const saveJob = vi.fn(async () => ({}));
    renderJobs({
      saveJob,
      invocationCatalog: async () => ({ skills: [{ name: 'daily-&-brief', skillType: 'UserSkill' }], workflows: [] }),
    }, '/jobs?createFromSkill=daily-%26-brief');

    const dialog = await screen.findByRole('dialog', { name: 'Create job' });
    expect(within(dialog).getByRole('textbox', { name: 'Job message Markdown editor' })).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: 'Job message Markdown editor' })).toHaveTextContent('/daily-&-brief');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/jobs$/));

    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Daily skill brief' } });
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Description/ }), { target: { value: 'Prepare the daily skill brief.' } });
    const createButton = within(dialog).getByRole('button', { name: 'Create job' });
    await waitFor(() => expect(createButton).toBeEnabled());
    fireEvent.click(createButton);

    await waitFor(() => expect(saveJob).toHaveBeenCalledWith('user-1', 'agent-1', {
      id: 'daily-skill-brief',
      body: expect.objectContaining({
        jobId: 'daily-skill-brief',
        executionMode: 'Message',
        message: '/daily-&-brief',
      }),
    }));
  });

  it('warns and blocks creation when the selected agent cannot invoke the source skill', async () => {
    renderJobs({
      listAgents: async () => [
        { agentId: 'agent-1', displayName: 'Restricted agent', kind: 'UserAgent' },
        { agentId: 'agent-2', displayName: 'Compatible agent', kind: 'UserAgent' },
      ],
      invocationCatalog: async (agentId) => ({ skills: agentId === 'agent-2' ? [{ name: 'restricted-skill' }] : [], workflows: [] }),
    }, '/jobs?createFromSkill=restricted-skill');

    const dialog = await screen.findByRole('dialog', { name: 'Create job' });
    expect(await within(dialog).findByText('Skill unavailable for this agent')).toBeInTheDocument();
    expect(within(dialog).getByText('The selected agent cannot invoke /restricted-skill. Choose an agent that has access to this skill.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Restricted skill job' } });
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Description/ }), { target: { value: 'Run the restricted skill.' } });
    expect(within(dialog).getByRole('button', { name: 'Create job' })).toBeDisabled();

    fireEvent.click(screen.getByRole('option', { name: 'Compatible agent', hidden: true }));
    await waitFor(() => expect(within(dialog).queryByText('Skill unavailable for this agent')).not.toBeInTheDocument());
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Create job' })).toBeEnabled());

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create job' })).not.toBeInTheDocument());
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/jobs$/);
  });
});
