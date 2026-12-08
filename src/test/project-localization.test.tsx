import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ProjectsPage } from '../pages/ProjectsPage';
import { ProjectNoteDialog } from '../components/ProjectNoteDialog';
import { ProjectEmbeddingSettings } from '../components/ProjectEmbeddingSettings';
import { getLocalization, setLocalization } from '../localization/store';
import { projectSearchNotice, projectStatusLabel } from '../localization/projects';
import { plural } from '../localization/translate';
import { installApi, tauriApi } from '../lib/ipc';
import { createMockApi } from '../lib/mockApi';
import { notifications } from '../lib/notifications';
import { backendConnection } from '../lib/backendConnection';
import type { Project, ProjectEmbeddingConfig } from '../lib/projects';
import { theme } from '../theme';

const project: Project = { projectId: 'a'.repeat(32), name: 'Website relaunch', goal: 'Publish the site', instructions: 'Keep original instructions', archived: false,
  folderPath: 'Projects/' + 'a'.repeat(32), updatedAt: '2026-10-10T23:30:00Z', revision: 1 };
const embedding: ProjectEmbeddingConfig = { provider: 'LMStudio', model: 'multilingual-v2', modelVersion: 'Q8', documentPrefix: 'passage: ', queryPrefix: 'query: ', generation: 'generation-1' };
const english = { language: 'en', dateFormat: 'DD.MM.YYYY', numberLocale: 'de-DE', hourCycle: 'h23', timeZone: 'Europe/Berlin' } as const;
function language(value: 'en' | 'de') { act(() => setLocalization({ ...getLocalization(), language: value })); }
function show(component: React.ReactNode, detail = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<MemoryRouter initialEntries={[detail ? '/projects?projectId=' + project.projectId : '/projects']}><MantineProvider theme={theme} env="test"><QueryClientProvider client={client}>{component}</QueryClientProvider></MantineProvider></MemoryRouter>);
}
beforeEach(() => {
  setLocalization({ ...english, language: 'de' });
  backendConnection.select('project-localization');
  vi.spyOn(notifications, 'show').mockReturnValue('test');
});
afterEach(() => { cleanup(); installApi(tauriApi); backendConnection.select(''); setLocalization(english); vi.restoreAllMocks(); });

describe('project localization', () => {
  it('localizes overview, archived states and dates while retaining project content', async () => {
    installApi(createMockApi({ listProjects: async () => [project, { ...project, projectId: 'b'.repeat(32), archived: true, updatedAt: 'invalid-date' }] }));
    show(<ProjectsPage />);
    expect(await screen.findByText('Website relaunch')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Projekte' })).toBeInTheDocument();
    expect(screen.getByText('Publish the site')).toBeInTheDocument();
    expect(screen.getByText('1 Projekt')).toBeInTheDocument();
    expect(screen.getByText('Aktualisiert am 11.10.2026 01:30')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Archiviert'));
    expect(await screen.findByText('Aktualisierungszeit nicht verfügbar')).toBeInTheDocument();
    language('en');
    expect(screen.getByRole('heading', { name: 'Projects' })).toBeInTheDocument();
    expect(screen.getByText('Update time unavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Active'));
    expect(screen.getByText('Updated 11.10.2026 01:30')).toBeInTheDocument();
  });

  it('localizes empty lists and keeps project drafts on a language switch', async () => {
    const createProject = vi.fn(async () => project);
    installApi(createMockApi({ listProjects: async () => [], createProject }));
    show(<ProjectsPage />);
    expect(await screen.findByText('Noch keine Projekte')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Archiviert'));
    expect(screen.getByText('Keine archivierten Projekte')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Neues Projekt' }));
    fireEvent.change(screen.getByRole('textbox', { name: /^Name/ }), { target: { value: 'English draft' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Ziel' }), { target: { value: 'My goal' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Projektanweisungen' }), { target: { value: 'My instructions' } });
    language('en');
    expect(screen.getByRole('textbox', { name: /^Name/ })).toHaveValue('English draft');
    expect(screen.getByRole('textbox', { name: 'Goal' })).toHaveValue('My goal');
    expect(screen.getByRole('textbox', { name: 'Project instructions' })).toHaveValue('My instructions');
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save project' }));
    await waitFor(() => expect(createProject).toHaveBeenCalledWith(expect.objectContaining({ name: 'English draft', goal: 'My goal', instructions: 'My instructions', archived: false })));
  });

  it('localizes detail tabs, search notices and counts without changing query or source content', async () => {
    const searchProject = vi.fn(async () => ({ mode: 'text', incomplete: true, notice: 'Semantic search unavailable; using text search.',
      sections: [{ path: 'Notes/example.md', version: 'v1', offset: 1234, text: 'Original source text', reference: '', score: 1 }] }));
    installApi(createMockApi({ listProjects: async () => [project], listAgents: async () => [], listProjectChats: async () => [],
      listProjectSources: async () => [{ path: 'Notes/example.md', status: 'unavailable' }],
      projectIndex: async () => ({ state: 'partial', documents: 1234, sections: 2345 }), searchProject }));
    show(<ProjectsPage />, true);
    expect(await screen.findByRole('heading', { name: 'Website relaunch', level: 2 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Projekt bearbeiten' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Projekt archivieren' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Projektchats' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Wissen' }));
    expect(await screen.findByText('Teilweise indexiert')).toBeInTheDocument();
    expect(screen.getByText('1.234')).toBeInTheDocument();
    expect(screen.getByText('2.345')).toBeInTheDocument();
    expect(screen.getByText('Nicht verfügbar')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Verknüpfung zu Notes/example.md entfernen' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Projektwissen durchsuchen' }), { target: { value: 'Original query' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suche' }));
    expect(await screen.findByText('Semantische Suche nicht verfügbar; Textsuche wird verwendet.')).toBeInTheDocument();
    expect(searchProject).toHaveBeenCalledWith(project.projectId, 'Original query');
    expect(screen.getByText('1 Treffer')).toBeInTheDocument();
    expect(screen.getByText('Abschnitt 1.234')).toBeInTheDocument();
    expect(screen.getByText('Original source text')).toBeInTheDocument();
    language('en');
    expect(screen.getByRole('textbox', { name: 'Search project knowledge' })).toHaveValue('Original query');
    expect(screen.getByText('Semantic search unavailable; using text search.')).toBeInTheDocument();
    expect(screen.getByText('1 result')).toBeInTheDocument();
    language('de');
    fireEvent.click(screen.getByRole('tab', { name: 'Übersicht' }));
    expect(screen.getByRole('heading', { name: 'Projektübersicht' })).toBeInTheDocument();
    expect(screen.getByText('Keep original instructions')).toBeInTheDocument();
    expect(screen.getByText(project.folderPath)).toBeInTheDocument();
    expect(screen.getByText(/12\.000 Zeichen pro Anfrage.*3\.000 Token/)).toBeInTheDocument();
  });

  it('preserves edits and revision when updating a project across languages', async () => {
    const updateProject = vi.fn(async () => project);
    installApi(createMockApi({ listProjects: async () => [project], listAgents: async () => [], updateProject }));
    show(<ProjectsPage />, true);
    fireEvent.click(await screen.findByRole('button', { name: 'Projekt bearbeiten' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox', { name: 'Ziel' }), { target: { value: 'Changed goal' } });
    language('en');
    expect(dialog.getByRole('textbox', { name: 'Goal' })).toHaveValue('Changed goal');
    fireEvent.click(dialog.getByRole('button', { name: 'Save project' }));
    await waitFor(() => expect(updateProject).toHaveBeenCalledWith(project.projectId, { name: project.name, goal: 'Changed goal', instructions: project.instructions, archived: false, revision: 1 }));
  });

  it('initializes a localized note title once and preserves edited notes and operation ids on retry', async () => {
    const saveProjectNote = vi.fn().mockRejectedValueOnce({ code: 'forbidden', status: 403 }).mockResolvedValue({});
    const close = vi.fn();
    installApi(createMockApi({ saveProjectNote }));
    show(<ProjectNoteDialog projectId={project.projectId} content="Original content" onClose={close} />);
    expect(screen.getByRole('textbox', { name: /Notiztitel/ })).toHaveValue('Projektwissen');
    language('en');
    expect(screen.getByRole('textbox', { name: /Note title/ })).toHaveValue('Projektwissen');
    fireEvent.change(screen.getByRole('textbox', { name: /Note title/ }), { target: { value: 'Edited title' } });
    fireEvent.change(screen.getByRole('textbox', { name: /Knowledge to save/ }), { target: { value: 'Edited content' } });
    language('de');
    fireEvent.click(screen.getByRole('button', { name: 'Wissen speichern' }));
    await waitFor(() => expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ color: 'red', message: 'Du hast keine Berechtigung für diese Aktion.' })));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Wissen speichern' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Wissen speichern' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(saveProjectNote.mock.calls[0]).toEqual(saveProjectNote.mock.calls[1]);
    expect(saveProjectNote.mock.calls[1]![1]).toMatchObject({ title: 'Edited title', content: 'Edited content' });
    expect(notifications.show).toHaveBeenCalledWith({ message: 'Wissen wurde im Vault-Ordner des Projekts gespeichert.' });
  });

  it.each(['LMStudio', 'Ollama'] as const)('localizes %s embedding settings and retains wire values across a language switch', async (provider) => {
    const config = { ...embedding, provider };
    const saveProjectEmbeddings = vi.fn(async (body: ProjectEmbeddingConfig) => body);
    const testProjectEmbeddings = vi.fn(async () => ({ dimensions: 1234, generation: 'generation-1' }));
    installApi(createMockApi({ getProjectEmbeddings: async () => config, saveProjectEmbeddings, testProjectEmbeddings }));
    show(<ProjectEmbeddingSettings />);
    expect(await screen.findByRole('textbox', { name: /Installiertes Embedding-Modell/ })).toHaveValue(config.model);
    expect(screen.getByText('Projekt-Embeddings')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Embedding-Anbieter' })).toHaveValue(provider === 'LMStudio' ? 'LM Studio' : 'Ollama');
    fireEvent.change(screen.getByRole('textbox', { name: 'Dokumentpräfix' }), { target: { value: 'Edited passage: ' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Suchanfragenpräfix' }), { target: { value: 'Edited query: ' } });
    language('en');
    expect(screen.getByText('Project embeddings')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Document prefix' })).toHaveValue('Edited passage: ');
    expect(screen.getByRole('textbox', { name: 'Search query prefix' })).toHaveValue('Edited query: ');
    language('de');
    fireEvent.click(screen.getByRole('button', { name: 'Gespeicherte Verbindung testen' }));
    await waitFor(() => expect(notifications.show).toHaveBeenCalledWith({ message: 'Lokales Embedding-Modell verbunden (1.234 Dimensionen).' }));
    fireEvent.click(screen.getByRole('button', { name: 'Embedding-Einstellungen speichern' }));
    await waitFor(() => expect(saveProjectEmbeddings).toHaveBeenCalledWith({ ...config, documentPrefix: 'Edited passage: ', queryPrefix: 'Edited query: ' }));
    await waitFor(() => expect(notifications.show).toHaveBeenCalledWith({ message: 'Embedding-Konfiguration gespeichert. Projektindizes werden neu aufgebaut.' }));
  });

  it('offers localized text search only without changing the empty provider value', async () => {
    const config = { ...embedding, provider: '' as const };
    const saveProjectEmbeddings = vi.fn(async () => config);
    installApi(createMockApi({ getProjectEmbeddings: async () => config, saveProjectEmbeddings }));
    show(<ProjectEmbeddingSettings />);
    expect(await screen.findByRole('combobox', { name: 'Embedding-Anbieter' })).toHaveValue('Nur Textsuche');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Gespeicherte Verbindung testen' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Embedding-Einstellungen speichern' }));
    await waitFor(() => expect(saveProjectEmbeddings).toHaveBeenCalledWith(config));
  });

  it('localizes embedding failures and preserves settings for retry', async () => {
    installApi(createMockApi({ getProjectEmbeddings: async () => embedding, testProjectEmbeddings: async () => { throw { code: 'forbidden', status: 403 }; } }));
    show(<ProjectEmbeddingSettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gespeicherte Verbindung testen' }));
    await waitFor(() => expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ color: 'red', message: 'Du hast keine Berechtigung für diese Aktion.' })));
    expect(screen.getByRole('textbox', { name: /Installiertes Embedding-Modell/ })).toHaveValue(embedding.model);
  });

  it('maps known statuses and notices, preserves unknown identifiers, and uses regional plural counts', () => {
    const statuses = { pending: 'Indexierung ausstehend', ready: 'Bereit', text: 'Nur Textsuche', partial: 'Teilweise indexiert', available: 'verfügbar', unavailable: 'Nicht verfügbar', unsupported: 'Nicht unterstützt' };
    for (const [value, label] of Object.entries(statuses)) expect(projectStatusLabel(value)).toBe(label);
    expect(projectStatusLabel('future-state')).toBe('future-state');
    expect(projectStatusLabel('toString')).toBe('toString');
    expect(projectSearchNotice('Some sources are awaiting indexing.')).toBe('Einige Quellen warten auf die Indexierung.');
    expect(projectSearchNotice('Future notice')).toBe('Future notice');
    expect(plural(0, { one: '{count} project', other: '{count} projects' })).toBe('0 Projekte');
    expect(plural(1234, { one: '{count} project', other: '{count} projects' })).toBe('1.234 Projekte');
    expect(plural(2, { one: '{count} result', other: '{count} results' })).toBe('2 Treffer');
    language('en');
    expect(projectStatusLabel('ready')).toBe('Ready');
    expect(projectSearchNotice('Some sources are awaiting indexing.')).toBe('Some sources are awaiting indexing.');
    expect(plural(2, { one: '{count} result', other: '{count} results' })).toBe('2 results');
  });
});
