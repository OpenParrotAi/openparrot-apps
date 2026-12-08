import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ProjectBadge } from '../components/ProjectBadge';
import { VaultProjects, VaultProjectDialog } from '../components/VaultProjects';
import { ChatProject, ChatProjectDialog } from '../components/ChatProject';
import { PersonalVaultPage } from '../pages/WorkspacesPage';
import { installApi, tauriApi } from '../lib/ipc';
import { createMockApi } from '../lib/mockApi';
import { backendConnection } from '../lib/backendConnection';
import { setLocalization } from '../localization/store';
import { selectLocalizationAccount } from '../localization/account';
import { messages } from '../localization/messages';
import { t } from '../localization/translate';
import type { Project, ProjectSourceAssignment } from '../lib/projects';
import type { ChatSessionRecord } from '../types';
import { theme } from '../theme';

vi.mock('../components/MarkdownEditor', () => ({ MarkdownEditor: ({ value, onChange }: { value: string; onChange(value: string): void }) => <div>Document content<textarea aria-label="Draft content" value={value} onChange={(event) => onChange(event.currentTarget.value)} /></div> }));
const project: Project = { projectId: 'a'.repeat(32), name: 'Website relaunch', goal: '', instructions: '', archived: false,
  folderPath: 'Projects/' + 'a'.repeat(32), updatedAt: '2026-10-10T12:00:00Z', revision: 1 };
const otherProject = { ...project, projectId: 'b'.repeat(32), name: 'Other project', folderPath: 'Projects/' + 'b'.repeat(32) };
const chat: ChatSessionRecord = { chatSessionId: 'chat-a', agentId: 'agent', title: 'Alpha', projectId: project.projectId,
  createdAt: '2026-10-10T12:00:00Z', lastActivityAt: '2026-10-10T12:00:00Z', isWorking: false, hasPendingQuestion: false };
function show(component: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrap = (element: React.ReactNode) => <MemoryRouter><MantineProvider theme={theme} env="test"><QueryClientProvider client={client}>{element}</QueryClientProvider></MantineProvider></MemoryRouter>;
  const result = render(wrap(component));
  return { ...result, client, rerender: (element: React.ReactNode) => result.rerender(wrap(element)) };
}
beforeEach(() => {
  localStorage.clear();
  selectLocalizationAccount();
  setLocalization({ language: 'en', dateFormat: 'MM/DD/YYYY', numberLocale: 'en-US', hourCycle: 'h23', timeZone: 'UTC' });
  backendConnection.select('project-navigation-' + Math.random());
});
afterEach(() => { cleanup(); installApi(tauriApi); backendConnection.select(''); });

describe('project navigation', () => {
  it.each([49, 50, 51])('limits a %s-character project name and preserves its full accessible name', (length) => {
    const name = 'Ü'.repeat(length);
    show(<ProjectBadge project={{ ...project, name }} />);
    const badge = screen.getByRole('link', { name: `Open project ${name}` });
    expect(badge).toHaveTextContent(length <= 50 ? name : 'Ü'.repeat(47) + '...');
    expect(badge.textContent).toHaveLength(Math.min(length, 50));
    expect(badge).toHaveAttribute('href', `/projects?projectId=${project.projectId}`);
    expect(badge).toHaveAttribute('title', name);
  });

  it('preserves Unicode characters and mixed-case names', () => {
    const name = 'My project ' + '🦜'.repeat(45);
    show(<ProjectBadge project={{ ...project, name }} />);
    expect(screen.getByRole('link')).toHaveTextContent(Array.from(name).slice(0, 47).join('') + '...');
    expect(screen.getByRole('link')).toHaveStyle({ textTransform: 'none' });
  });

  it('unlinks only explicit membership and refreshes the badges', async () => {
    let memberships = [project, otherProject];
    const path = project.folderPath + '/note.md';
    const unlinkProjectSource = vi.fn(async () => { memberships = [project]; });
    installApi(createMockApi({ projectsForSource: async () => memberships, unlinkProjectSource }));
    show(<VaultProjects path={path} active />);
    const automatic = await screen.findByRole('link', { name: `Open project ${project.name}` });
    expect(automatic).toHaveAttribute('title', expect.stringContaining('Move this file out of the project folder'));
    expect(screen.queryByRole('button', { name: `Unlink from project ${project.name}` })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: `Unlink from project ${otherProject.name}` }));
    await waitFor(() => expect(unlinkProjectSource).toHaveBeenCalledWith(otherProject.projectId, path));
    await waitFor(() => expect(screen.queryByRole('link', { name: `Open project ${otherProject.name}` })).not.toBeInTheDocument());
    expect(automatic).toBeInTheDocument();
  });

  it('retains membership after an unlink failure and permits retry', async () => {
    const unlinkProjectSource = vi.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue({});
    installApi(createMockApi({ projectsForSource: async () => [project], unlinkProjectSource }));
    show(<VaultProjects path="note.md" active />);
    fireEvent.click(await screen.findByRole('button', { name: `Unlink from project ${project.name}` }));
    await waitFor(() => expect(screen.getByRole('button', { name: `Unlink from project ${project.name}` })).toBeEnabled());
    expect(screen.getByRole('link')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: `Unlink from project ${project.name}` }));
    await waitFor(() => expect(unlinkProjectSource).toHaveBeenCalledTimes(2));
  });

  it('links through the clicked file menu, even when another document is selected', async () => {
    const assignProjectSource = vi.fn(async () => ({ previousPath: 'second.md', path: project.folderPath + '/second.md' }));
    installApi(createMockApi({ listProjects: async () => [project], projectsForSource: async () => [project], assignProjectSource,
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, accessMode: 'readWrite' }],
      listWorkspaceEntries: async () => [{ path: 'first.md', name: 'first.md', kind: 'file' }, { path: 'second.md', name: 'second.md', kind: 'file' }, { path: 'folder', name: 'folder', kind: 'folder' }],
      previewWorkspaceEntry: async () => ({ text: '# Example', truncated: false }),
    }));
    show(<PersonalVaultPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'first.md' }));
    await screen.findByText('Document content');
    const heading = screen.getByTestId('document-heading');
    expect(heading.querySelector('.content-heading__title')).toHaveTextContent('first.md');
    expect(within(heading).getByRole('link')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Select project')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for second.md' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Link to project' }));
    fireEvent.click(await screen.findByRole('combobox', { name: 'Project' }));
    fireEvent.click(await screen.findByRole('option', { name: project.name }));
    fireEvent.click(screen.getByRole('button', { name: 'Link to project' }));
    await waitFor(() => expect(assignProjectSource).toHaveBeenCalledWith(project.projectId, { path: 'second.md', operationId: expect.stringMatching(/^[a-f0-9]{32}$/) }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(heading).toHaveTextContent('first.md');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for folder' }));
    await screen.findByRole('menuitem', { name: 'Rename' });
    expect(screen.queryByRole('menuitem', { name: 'Link to project' })).not.toBeInTheDocument();
  });

  it('retains the file assignment selection on failure and prevents repeated in-flight submission', async () => {
    let reject!: (reason: Error) => void;
    const assignProjectSource = vi.fn(() => new Promise<ProjectSourceAssignment>((_resolve, fail) => { reject = fail; }));
    const close = vi.fn();
    installApi(createMockApi({ listProjects: async () => [project], assignProjectSource }));
    show(<VaultProjectDialog path="target.md" active onClose={close} />);
    fireEvent.click(await screen.findByRole('combobox', { name: 'Project' }));
    fireEvent.click(await screen.findByRole('option', { name: project.name }));
    const save = screen.getByRole('button', { name: 'Link to project' });
    fireEvent.click(save);
    await waitFor(() => expect(save).toBeDisabled());
    fireEvent.click(save);
    expect(assignProjectSource).toHaveBeenCalledTimes(1);
    await act(async () => reject(new Error('Unavailable')));
    await waitFor(() => expect(save).toBeEnabled());
    expect(screen.getByRole('combobox', { name: 'Project' })).toHaveValue(project.name);
    expect(close).not.toHaveBeenCalled();
    expect(save).toBeEnabled();
  });

  it('keeps the same operation id when retrying a failed assignment', async () => {
    const assignProjectSource = vi.fn().mockRejectedValueOnce(new Error('Lost response'))
      .mockResolvedValue({ previousPath: 'target.md', path: project.folderPath + '/target-2.md' });
    const onAssigned = vi.fn();
    installApi(createMockApi({ listProjects: async () => [project], assignProjectSource }));
    show(<VaultProjectDialog path="target.md" active onClose={() => {}} onAssigned={onAssigned} />);
    fireEvent.click(await screen.findByRole('combobox', { name: 'Project' }));
    fireEvent.click(await screen.findByRole('option', { name: project.name }));
    const save = screen.getByRole('button', { name: 'Link to project' });
    fireEvent.click(save);
    await waitFor(() => expect(assignProjectSource).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(onAssigned).toHaveBeenCalledWith({ previousPath: 'target.md', path: project.folderPath + '/target-2.md' }));
    expect(assignProjectSource.mock.calls[0]).toEqual(assignProjectSource.mock.calls[1]);
  });

  it('follows the moved selected file and saves its unsaved draft at the returned path', async () => {
    const destination = project.folderPath + '/report-2.md';
    let moved = false;
    const assignProjectSource = vi.fn(async () => { moved = true; return { previousPath: 'report.md', path: destination }; });
    const listWorkspaceEntries = vi.fn(async () => moved ? [] : [{ path: 'report.md', name: 'report.md', kind: 'file' }]);
    const mutateWorkspaceEntry = vi.fn(async () => ({ version: 'next' }));
    installApi(createMockApi({ listProjects: async () => [project], assignProjectSource, listWorkspaceEntries, mutateWorkspaceEntry,
      listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, accessMode: 'readWrite' }],
      previewWorkspaceEntry: async () => ({ text: '# Saved', version: 'original', truncated: false }) }));
    show(<PersonalVaultPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'report.md' }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'Draft content' }), { target: { value: '# Unsaved draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Actions for report.md' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Link to project' }));
    fireEvent.click(await screen.findByRole('combobox', { name: 'Project' }));
    fireEvent.click(await screen.findByRole('option', { name: project.name }));
    fireEvent.click(screen.getByRole('button', { name: 'Link to project' }));
    await waitFor(() => expect(screen.getByTestId('document-heading')).toHaveTextContent('report-2.md'));
    expect(screen.getByRole('textbox', { name: 'Draft content' })).toHaveValue('# Unsaved draft');
    await waitFor(() => expect(listWorkspaceEntries.mock.calls.length).toBeGreaterThan(1));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mutateWorkspaceEntry).toHaveBeenCalledWith('vault', 'saveFile', {
      path: destination, text: '# Unsaved draft', expectedVersion: 'original',
    }));
  });

  it.each([{ isWorking: true }, { hasPendingQuestion: true }, { compressing: true }])('locks chat unlink during %j', async (lock) => {
    installApi(createMockApi({ listProjects: async () => [project] }));
    show(<ChatProject chat={{ ...chat, ...lock }} agentId="agent" active compressing={'compressing' in lock} />);
    expect(await screen.findByRole('button', { name: `Unlink from project ${project.name}` })).toBeDisabled();
    expect(screen.getByRole('link')).toBeInTheDocument();
  });

  it('locks project writes when the backend is unavailable', async () => {
    installApi(createMockApi({ listProjects: async () => [project] }));
    show(<ChatProject chat={chat} agentId="agent" active />);
    const button = await screen.findByRole('button', { name: `Unlink from project ${project.name}` });
    act(() => backendConnection.probe({ state: 'unreachable' }, backendConnection.begin()));
    expect(button).toBeDisabled();
  });

  it('unlinks a chat using null and refreshes its chat lists', async () => {
    const assignChatProject = vi.fn(async () => ({ ...chat, projectId: null }));
    installApi(createMockApi({ listProjects: async () => [project], assignChatProject }));
    const { client } = show(<ChatProject chat={chat} agentId="agent" active />);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    fireEvent.click(await screen.findByRole('button', { name: `Unlink from project ${project.name}` }));
    await waitFor(() => expect(assignChatProject).toHaveBeenCalledWith('agent', 'chat-a', null));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['chat-sessions'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['project-chats'] });
  });

  it('retains a changed chat assignment after failure, and locks it if compression starts', async () => {
    const assignChatProject = vi.fn().mockRejectedValue(new Error('Unavailable'));
    installApi(createMockApi({ listProjects: async () => [project, otherProject], getChatHistoryCompression: async () => null, assignChatProject }));
    const close = vi.fn();
    const view = show(<ChatProjectDialog chat={chat} accountKey="account" agentId="agent" active onClose={close} />);
    fireEvent.click(await screen.findByRole('combobox', { name: 'Project' }));
    fireEvent.click(await screen.findByRole('option', { name: otherProject.name }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save assignment' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save assignment' }));
    await waitFor(() => expect(assignChatProject).toHaveBeenCalledWith('agent', 'chat-a', otherProject.projectId));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save assignment' })).toBeEnabled());
    expect(screen.getByRole('combobox', { name: 'Project' })).toHaveValue(otherProject.name);
    expect(close).not.toHaveBeenCalled();
    view.rerender(<ChatProjectDialog chat={chat} accountKey="account" agentId="agent" active compressing onClose={close} />);
    expect(screen.getByRole('button', { name: 'Save assignment' })).toBeDisabled();
  });

  it('detects compression of an unselected chat before allowing assignment', async () => {
    installApi(createMockApi({ listProjects: async () => [project], getChatHistoryCompression: async () => ({ Status: 'Running' }) }));
    show(<ChatProjectDialog chat={chat} accountKey="account" agentId="agent" active onClose={() => {}} />);
    await screen.findByRole('combobox', { name: 'Project' });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Project' })).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Save assignment' })).toBeDisabled();
  });

  it('uses Job and Jobs throughout German job translations', () => {
    act(() => setLocalization({ language: 'de', dateFormat: 'DD.MM.YYYY', numberLocale: 'de-DE', hourCycle: 'h23', timeZone: 'Europe/Berlin' }));
    expect(t('Job')).toBe('Job');
    expect(t('Jobs')).toBe('Jobs');
    expect(t('Create job')).toBe('Job erstellen');
    for (const [key, value] of Object.entries(messages)) {
      if (/job/i.test(key)) expect(value, key).not.toMatch(/auftrag|aufträge/i);
    }
  });
});

