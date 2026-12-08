import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { EditorView } from '@codemirror/view';
import { TasksPage } from '../pages/TasksPage';
import { AuthProvider } from '../auth/AuthContext';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi, type OpenParrotApi } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { theme } from '../theme';

const backlog = { taskId: 'backlog-1', userId: 'user-1', agentId: 'agent-1', title: 'Backlog card', description: 'Do the work', status: 'Backlog', createdAt: '2026-08-08T10:00:00Z' };

function dataTransfer() {
  const values = new Map<string, string>();
  return {
    effectAllowed: 'none',
    dropEffect: 'none',
    setData: (type: string, value: string) => values.set(type, value),
    getData: (type: string) => values.get(type) ?? '',
  } as unknown as DataTransfer;
}

function LocationProbe() {
  const location = useLocation();
  return <output aria-label="location">{`${location.pathname}${location.search}`}</output>;
}

function renderTasks(overrides: Partial<OpenParrotApi> = {}) {
  installApi(createMockApi({
    listAgents: async () => [{ agentId: 'agent-1', displayName: 'Agent', kind: 'UserAgent' }],
    listTasks: async () => [backlog],
    usageLimit: async () => ({ blocked: false }),
    ...overrides,
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const result = render(<MemoryRouter initialEntries={['/tasks']}><MantineProvider theme={theme} defaultColorScheme="dark"><Notifications /><QueryClientProvider client={client}><AuthProvider><TasksPage /><LocationProbe /></AuthProvider></QueryClientProvider></MantineProvider></MemoryRouter>);
  return { ...result, client };
}

afterEach(() => {
  cleanup();
  installApi(tauriApi);
  localStorage.clear();
});

describe('TasksPage interactions', () => {
  it('clears an editor selection when its agent becomes a backend agent', async () => {
    let currentAgents = [{ agentId: 'agent-1', displayName: 'Agent', kind: 'UserAgent' }];
    const { client } = renderTasks({ listAgents: async () => currentAgents });
    const agentFilter = await screen.findByRole('combobox', { name: 'Agent filter' });
    fireEvent.click(screen.getByRole('option', { name: 'Agent', hidden: true }));
    expect(agentFilter).toHaveValue('Agent');
    const newTask = await screen.findByRole('button', { name: 'New task' });
    await waitFor(() => expect(newTask).toBeEnabled());
    fireEvent.click(newTask);
    const agentSelect = await screen.findByRole('combobox', { name: 'Agent' });
    expect(agentSelect).toHaveValue('Agent');

    currentAgents = [{ agentId: 'agent-1', displayName: 'Agent', kind: 'BackofficeAgent' }];
    await client.invalidateQueries({ queryKey: queryKeys.agents });

    await waitFor(() => expect(agentSelect).toHaveValue(''));
    expect(agentFilter).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Create task' })).toBeDisabled();
  });

  it('ignores a stale admin user scope for non-admin task requests', async () => {
    localStorage.setItem('openparrot-admin-user-scope', JSON.stringify('another-user'));
    const listTasks = vi.fn(async () => [backlog]);
    const adminListUsers = vi.fn(async () => { throw new Error('Admin APIs must not be called.'); });
    const adminGetUserAssignments = vi.fn(async () => { throw new Error('Admin APIs must not be called.'); });

    renderTasks({ listTasks, adminListUsers, adminGetUserAssignments });

    expect(await screen.findByText('Backlog card')).toBeInTheDocument();
    await waitFor(() => expect(listTasks).toHaveBeenCalledWith({ userId: 'user-1', agentId: undefined }));
    expect(listTasks).not.toHaveBeenCalledWith(expect.objectContaining({ userId: 'another-user' }));
    expect(adminListUsers).not.toHaveBeenCalled();
    expect(adminGetUserAssignments).not.toHaveBeenCalled();
    await waitFor(() => expect(localStorage.getItem('openparrot-admin-user-scope')).toBe(JSON.stringify('user-1')));
  });

  it('creates a backlog task with a trimmed Markdown prompt', async () => {
    const createTask = vi.fn(async () => ({}));
    renderTasks({ createTask });
    const newTask = await screen.findByRole('button', { name: 'New task' });
    await waitFor(() => expect(newTask).toBeEnabled());
    fireEvent.click(newTask);

    const saveButton = await screen.findByRole('button', { name: 'Create task' });
    expect(screen.getByRole('radiogroup', { name: 'Markdown view mode' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Document' })).toBeChecked();
    expect(saveButton).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: '  Markdown task  ' } });
    expect(saveButton).toBeDisabled();

    fireEvent.click(await screen.findByRole('radio', { name: 'Markdown' }));
    const textbox = screen.getByRole('textbox', { name: 'Task prompt Markdown editor' });
    const editor = EditorView.findFromDOM(textbox)!;
    act(() => editor.dispatch({ changes: { from: 0, insert: '  # Execute\n\n- Verify output  ' } }));
    fireEvent.click(saveButton);

    await waitFor(() => expect(createTask).toHaveBeenCalledWith({
      userId: 'user-1',
      body: { agentId: 'agent-1', title: 'Markdown task', description: '# Execute\n\n- Verify output' },
    }));
  });

  it('edits an existing backlog prompt through the Markdown editor', async () => {
    const updateTask = vi.fn(async () => ({}));
    renderTasks({ updateTask });
    fireEvent.click((await screen.findByText('Backlog card')).closest('.task-card')!);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit task' }));

    fireEvent.click(await screen.findByRole('radio', { name: 'Markdown' }));
    const textbox = await screen.findByRole('textbox', { name: 'Task prompt Markdown editor' });
    const editor = EditorView.findFromDOM(textbox)!;
    expect(editor.state.doc.toString()).toBe('Do the work');
    act(() => editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: '## Updated\n\nDo the revised work.' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Save task' }));

    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('backlog-1', {
      userId: 'user-1',
      body: { agentId: 'agent-1', title: 'Backlog card', description: '## Updated\n\nDo the revised work.' },
    }));
  });

  it.each([
    ['empty Todos', []],
    ['populated Todos', [{ taskId: 'todo-1', userId: 'user-1', agentId: 'agent-1', title: 'Queued card', description: 'Queued', status: 'Todos', createdAt: '2026-08-08T11:00:00Z' }]],
  ])('dispatches a Backlog card exactly once onto %s', async (_label, todos) => {
    const dispatchTask = vi.fn(async () => ({}));
    renderTasks({ listTasks: async () => [backlog, ...todos], dispatchTask });
    const backlogCard = (await screen.findByText('Backlog card')).closest('.task-card') as HTMLElement;
    const target = screen.getByTestId('todos-drop-target');
    const nestedTarget = todos.length ? (screen.getByText('Queued card').closest('.task-card') as HTMLElement) : screen.getByText('Drop backlog cards here to start them.');
    const transfer = dataTransfer();
    fireEvent.dragStart(backlogCard, { dataTransfer: transfer });
    fireEvent.dragEnter(target, { dataTransfer: transfer });
    fireEvent.dragEnter(nestedTarget, { dataTransfer: transfer });
    fireEvent.dragLeave(nestedTarget, { dataTransfer: transfer });
    expect(target).toHaveClass('is-drop-target');
    fireEvent.dragOver(nestedTarget, { dataTransfer: transfer });
    fireEvent.drop(nestedTarget, { dataTransfer: transfer });
    fireEvent.drop(target, { dataTransfer: transfer });
    await waitFor(() => expect(dispatchTask).toHaveBeenCalledTimes(1));
    expect(dispatchTask).toHaveBeenCalledWith('backlog-1', 'user-1');
  });

  it('opens Personal Vault references from terminal task output', async () => {
    renderTasks({ listTasks: async () => [{ ...backlog, taskId: 'done-1', title: 'Finished task', status: 'Done', resultSummary: 'Saved as `inbox/result.md`.' }] });
    fireEvent.click(await screen.findByText('Finished task'));
    fireEvent.click(await screen.findByRole('button', { name: 'Open inbox/result.md in Personal Vault' }));
    expect(screen.getByLabelText('location')).toHaveTextContent('/vault?vaultPath=inbox%2Fresult.md');
  });

  it('keeps a task waiting for user input visible in the In progress lane', async () => {
    renderTasks({ listTasks: async () => [{
      ...backlog,
      taskId: 'waiting-1',
      title: 'Waiting task',
      status: 'WaitingForInput',
      runId: 'run-1',
    }] });

    const card = (await screen.findByText('Waiting task')).closest('.task-card') as HTMLElement;
    expect(card).toHaveClass('is-waiting-for-input');
    expect(card).toHaveTextContent('Waiting for input');
    expect(screen.getByText('In progress').closest('.task-column')).toContainElement(card);
  });
});
