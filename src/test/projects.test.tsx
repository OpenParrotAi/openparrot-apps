import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ProjectsPage } from '../pages/ProjectsPage';
import { ProjectNoteDialog } from '../components/ProjectNoteDialog';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { theme } from '../theme';
import type { Project } from '../lib/projects';
import { getLocalization, setLocalization } from '../localization/store';
import { MobilePageHeaderScope } from '../mobile/MobilePageHeader';
import { notifications } from '../lib/notifications';
import { messages } from '../localization/messages';

const project: Project = { projectId: 'a'.repeat(32), name: 'Website relaunch', goal: 'Publish the new site', instructions: '', archived: false, folderPath: 'Projects/' + 'a'.repeat(32), updatedAt: '2026-10-09T12:00:00Z', revision: 1 };
const archivedProject: Project = { ...project, projectId: 'b'.repeat(32), name: 'Archived campaign', archived: true, folderPath: 'Projects/' + 'b'.repeat(32) };
function show(component: React.ReactNode, route = '/projects') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<MemoryRouter initialEntries={[route]}><MantineProvider theme={theme} env="test"><QueryClientProvider client={client}>{component}</QueryClientProvider></MantineProvider></MemoryRouter>);
}
beforeEach(() => setLocalization({ language: 'en', dateFormat: 'MM/DD/YYYY', numberLocale: 'en-US', hourCycle: 'h23', timeZone: 'UTC' }));
afterEach(() => { cleanup(); installApi(tauriApi); vi.restoreAllMocks(); });

function MobileProjects() {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  return <div className="mobile-shell"><div ref={setTarget} data-testid="mobile-project-actions" /><MobilePageHeaderScope active actionsTarget={target}><ProjectsPage /></MobilePageHeaderScope></div>;
}

describe('Projects', () => {
  it('uses the shared page layout and switches between active and archived cards', async () => {
    installApi(createMockApi({ listProjects: async () => [project, archivedProject] }));
    const view = show(<ProjectsPage />);
    expect(await screen.findByText('Website relaunch')).toBeInTheDocument();
    expect(view.container.querySelector('.page.projects-page')).toBeInTheDocument();
    expect(view.container.querySelector('.projects-grid .glass-panel')).toBeInTheDocument();
    expect(screen.queryByText('Archived campaign')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Archived'));
    expect(await screen.findByText('Archived campaign')).toBeInTheDocument();
    expect(screen.queryByText('Website relaunch')).not.toBeInTheDocument();
  });
  it('opens a project and returns to the overview', async () => {
    installApi(createMockApi({ listProjects: async () => [project], projectIndex: async () => ({ state: 'text', documents: 0, sections: 0 }), listAgents: async () => [] }));
    show(<ProjectsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    expect(await screen.findByRole('heading', { name: 'Website relaunch', level: 2 })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Chats' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    expect(await screen.findByText(project.folderPath)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All projects' }));
    expect(await screen.findByRole('button', { name: 'Open' })).toBeInTheDocument();
  });
  it.each(['en', 'de'] as const)('uses an accessible open-folder icon without visible text (%s)', async (language) => {
    setLocalization({ ...getLocalization(), language });
    installApi(createMockApi({ listProjects: async () => [project] }));
    show(<ProjectsPage />);
    const button = await screen.findByRole('button', { name: language === 'de' ? 'Öffnen' : 'Open' });
    expect(button.textContent).toBe('');
    expect(button.querySelector('svg')).toHaveClass('tabler-icon-folder-open');
    expect(button.querySelector('.tabler-icon-arrow-right')).toBeNull();
  });
  it('refreshes the actual folder path and status after provisioning', async () => {
    let ready = false;
    const projectFolder = vi.fn(async () => ({ folderPath: 'projects/website-relaunch', status: ready ? 'ready' as const : 'missing' as const }));
    const provisionProject = vi.fn(async () => { ready = true; return {}; });
    const notify = vi.spyOn(notifications, 'show').mockImplementation(() => 'notification');
    installApi(createMockApi({ listProjects: async () => [project], projectFolder, provisionProject }));
    show(<ProjectsPage />, '/projects?projectId=' + project.projectId);
    fireEvent.click(await screen.findByRole('tab', { name: 'Overview' }));
    expect(await screen.findByText('Not created yet')).toBeInTheDocument();
    expect(screen.getByText('projects/website-relaunch')).toBeInTheDocument();
    expect(screen.getByText('Creates the project folder in your Personal Vault. Existing files are preserved.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Prepare vault folder' }));
    expect(await screen.findByText('Folder exists')).toBeInTheDocument();
    await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ message: 'Personal Vault folder is ready.' })));
    expect(projectFolder).toHaveBeenCalledTimes(2);
    notify.mockRestore();
  });
  it('shows an unavailable status after a read failure and allows provisioning to be retried', async () => {
    setLocalization({ ...getLocalization(), language: 'de' });
    const projectFolder = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({ folderPath: project.folderPath, status: 'missing' });
    const provisionProject = vi.fn().mockRejectedValueOnce(new Error('The Personal Vault folder is unavailable or access was denied.')).mockResolvedValue({});
    const notify = vi.spyOn(notifications, 'show').mockImplementation(() => 'notification');
    installApi(createMockApi({ listProjects: async () => [project], projectFolder, provisionProject }));
    show(<ProjectsPage />, '/projects?projectId=' + project.projectId);
    fireEvent.click(await screen.findByRole('tab', { name: 'Übersicht' }));
    expect(await screen.findByText('Personal-Vault-Ordner nicht verfügbar')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Vault-Ordner vorbereiten' }));
    expect(await screen.findByText('Noch nicht angelegt')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Vault-Ordner vorbereiten' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Vault-Ordner vorbereiten' }));
    await waitFor(() => expect(provisionProject).toHaveBeenCalledTimes(2));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ message: 'Der Personal-Vault-Ordner ist nicht verfügbar oder der Zugriff wurde verweigert.' }));
    notify.mockRestore();
  });
  it('keeps Personal Vault in German catalog text', () => {
    for (const [key, translation] of Object.entries(messages)) {
      if (/personal vault/i.test(key)) expect(translation).toContain('Personal');
      expect(translation).not.toMatch(/Tresor/i);
    }
  });
  it.each(['en', 'de'] as const)('moves localized actions into the mobile page header (%s)', async (language) => {
    setLocalization({ language, dateFormat: 'MM/DD/YYYY', numberLocale: 'en-US', hourCycle: 'h23', timeZone: 'UTC' });
    const createLabel = language === 'de' ? 'Neues Projekt' : 'New project';
    const refreshLabel = language === 'de' ? 'Aktualisieren' : 'Refresh';
    installApi(createMockApi({ listProjects: async () => [] }));
    show(<MobileProjects />);
    expect(await screen.findByRole('button', { name: refreshLabel })).toHaveClass('mobile-page-refresh-trigger');
    expect(screen.getByRole('button', { name: createLabel })).toHaveClass('mobile-page-create-trigger');
    expect(screen.getByTestId('mobile-project-actions')).toContainElement(screen.getByRole('button', { name: createLabel }));
  });
  it('does not perform a knowledge search when opening a project', async () => {
    const searchProject = vi.fn(async () => ({ mode: 'text', sections: [], incomplete: true }));
    installApi(createMockApi({ listProjects: async () => [project], searchProject, projectIndex: async () => ({ state: 'text', documents: 0, sections: 0 }), listAgents: async () => [] }));
    show(<ProjectsPage />, '/projects?projectId=' + project.projectId);
    await screen.findByText('Website relaunch');
    expect(searchProject).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'Knowledge' }));
    fireEvent.change(screen.getByLabelText('Search project knowledge'), { target: { value: 'running costs' } });
    fireEvent.click(screen.getByRole('button', { name: /^Search$/ }));
    await waitFor(() => expect(searchProject).toHaveBeenCalledWith(project.projectId, 'running costs'));
    await screen.findByText('Text search');
  });
  it('creates metadata and provisions the stable project folder', async () => {
    const createProject = vi.fn(async () => project); const provisionProject = vi.fn(async () => ({}));
    installApi(createMockApi({ listProjects: async () => [], createProject, provisionProject }));
    show(<ProjectsPage />);
    expect(await screen.findByText('No projects yet')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Archived'));
    expect(await screen.findByText('No archived projects')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Active'));
    fireEvent.click(await screen.findByRole('button', { name: 'New project' }));
    fireEvent.change(await screen.findByRole('textbox', { name: /^Name/ }), { target: { value: 'Website relaunch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save project' }));
    await waitFor(() => expect(provisionProject).toHaveBeenCalledWith(project.projectId));
    expect(createProject).toHaveBeenCalledWith(expect.objectContaining({ name: 'Website relaunch', instructions: '' }));
  });
  it('keeps a newly created project when automatic folder preparation fails', async () => {
    let created = false;
    const createProject = vi.fn(async () => { created = true; return project; });
    const provisionProject = vi.fn().mockRejectedValueOnce(new Error('The Personal Vault folder is unavailable or access was denied.')).mockResolvedValue({});
    vi.spyOn(notifications, 'show').mockImplementation(() => 'notification');
    installApi(createMockApi({ listProjects: async () => created ? [project] : [], createProject, provisionProject,
      projectFolder: async () => ({ folderPath: project.folderPath, status: 'missing' }) }));
    show(<ProjectsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'New project' }));
    fireEvent.change(screen.getByRole('textbox', { name: /^Name/ }), { target: { value: project.name } });
    fireEvent.click(screen.getByRole('button', { name: 'Save project' }));
    expect(await screen.findByRole('heading', { name: project.name, level: 2 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Prepare vault folder' }));
    await waitFor(() => expect(provisionProject).toHaveBeenCalledTimes(2));
    expect(createProject).toHaveBeenCalledTimes(1);
  });
  it('preserves a stable operation id and the edited note on a retry', async () => {
    const saveProjectNote = vi.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue({});
    const close = vi.fn(); installApi(createMockApi({ saveProjectNote }));
    show(<ProjectNoteDialog projectId={project.projectId} content="Decision from the chat" chatSessionId="chat" messageId="message" onClose={close} />);
    fireEvent.change(screen.getByRole('textbox', { name: /Knowledge to save/ }), { target: { value: 'Edited decision' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save knowledge' }));
    await waitFor(() => expect(saveProjectNote).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save knowledge' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save knowledge' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(saveProjectNote.mock.calls[0]).toEqual(saveProjectNote.mock.calls[1]);
    expect(saveProjectNote.mock.calls[0]![1]).toMatchObject({ content: 'Edited decision', chatSessionId: 'chat', messageId: 'message' });
  });
});
