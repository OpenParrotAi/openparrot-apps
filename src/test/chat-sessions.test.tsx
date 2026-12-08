import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../auth/AuthContext';
import { ConfirmationProvider } from '../components/ConfirmationProvider';
import { ChatsPage } from '../pages/ChatsPage';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi, type OpenParrotApi } from '../lib/ipc';
import { createAppTheme, createAppearanceResolver, theme, themePresets, type AppearanceMode, type ThemePresetId } from '../theme';
import type { ChatSessionRecord } from '../types';
import { queryKeys } from '../lib/query';
import { getLocalization, setLocalization } from '../localization/store';
import { t } from '../localization/translate';

const chat = (id: string, title: string, busy = false): ChatSessionRecord => ({ chatSessionId: id, agentId: 'agent', title, createdAt: '2026-09-25T10:00:00Z', lastActivityAt: '2026-09-25T10:00:00Z', isWorking: busy, hasPendingQuestion: false });
function setup(overrides: Partial<OpenParrotApi> = {}, mobile = false, route = '/', initialAgentId?: string, appearance?: { preset: ThemePresetId; mode: AppearanceMode }) {
  let chats = [chat('a', 'Alpha'), chat('b', 'Beta')];
  const deleteChatSession = vi.fn(async (_agent: string, id: string) => { chats = chats.filter((item) => item.chatSessionId !== id); });
  const renameChatSession = vi.fn(async (_agent: string, id: string, title: string) => { chats = chats.map((item) => item.chatSessionId === id ? { ...item, title } : item); return chats.find((item) => item.chatSessionId === id)!; });
  const createChatSession = vi.fn(async () => { const added = chat('c', 'New chat'); chats = [added, ...chats]; return added; });
  const getChatMessages = vi.fn(async (_agent: string, id?: string) => [{ messageId: id, role: 'assistant', content: `Answer in ${id}` }]);
  installApi(createMockApi({
    listAgents: async () => [{ agentId: 'agent', displayName: 'Agent', kind: 'UserAgent' }],
    listChatSessions: async () => ({ items: chats }), getChatMessages,
    createChatSession, renameChatSession, deleteChatSession,
    getChatHistoryCompression: async () => null, ...overrides,
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const frame = (active = true) => <MemoryRouter initialEntries={[route]}><MantineProvider theme={appearance ? createAppTheme(appearance.preset) : theme} cssVariablesResolver={appearance ? createAppearanceResolver(appearance.preset) : undefined} forceColorScheme={appearance?.mode} env="test"><QueryClientProvider client={client}><ConfirmationProvider><AuthProvider><ChatsPage mobileSurface={mobile} initialAgentId={initialAgentId} isActive={active} /></AuthProvider></ConfirmationProvider></QueryClientProvider></MantineProvider></MemoryRouter>;
  const view = render(frame());
  return { client, getChatMessages, createChatSession, renameChatSession, deleteChatSession, setActive: (active: boolean) => view.rerender(frame(active)) };
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); setLocalization({ ...getLocalization(), language: 'en' }); if (typeof localStorage !== "undefined") localStorage.clear(); installApi(tauriApi); });
const choose = (title: string) => fireEvent.click(screen.getAllByText(title).find((node) => node.closest('.chat-session-select'))!.closest('button')!);

describe('chat sessions', () => {
  it.each([false, true])('naturally sorts project assignment and keeps it sorted after updates and language changes (mobile=%s)', async (mobile) => {
    const project = (projectId: string, name: string, archived = false) => ({ projectId, name, archived, goal: '', instructions: '', folderPath: `Projects/${projectId}`, updatedAt: '2026-10-10T12:00:00Z', revision: 1 });
    const projects = [project('d', 'Projekt 10'), project('c', 'projekt 2', true), project('b', 'Projekt 2'), project('a', 'Äpfel')];
    const { client } = setup({ listProjects: async () => projects }, mobile);
    await screen.findByText('Answer in a', {}, { timeout: 5000 });
    if (mobile) fireEvent.click(screen.getByRole('button', { name: 'Select chat' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Beta' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Assign or change project' }));
    await waitFor(() => expect(client.getQueryData(['projects'])).toEqual(projects));
    fireEvent.click(await screen.findByRole('combobox', { name: 'Project' }));
    await waitFor(() => expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Äpfel', 'Projekt 2', 'projekt 2 (Archived)', 'Projekt 10']));
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    await waitFor(() => expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Äpfel', 'Projekt 2', 'projekt 2 (Archiviert)', 'Projekt 10']));
    act(() => { client.setQueryData(['projects'], projects.map((item) => item.projectId === 'd' ? { ...item, name: 'Alpha' } : item)); });
    await waitFor(() => expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Alpha', 'Äpfel', 'Projekt 2', 'projekt 2 (Archiviert)']));
    act(() => screen.getByRole('combobox', { name: t('Project') }).focus());
    fireEvent.change(screen.getByRole('combobox', { name: t('Project') }), { target: { value: 'Projekt' } });
    await waitFor(() => expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Projekt 2', 'projekt 2 (Archiviert)']));
  });

  it.each(themePresets.flatMap(({ id }) => (['light', 'dark'] as const).map((mode) => ({ preset: id, mode }))))('retains message actions and their source in $preset/$mode', async (appearance) => {
    const question = 'Das Stadtwerk ist in Bayern und im Eigenbetrieb einer Stadt';
    const answer = 'An assistant answer';
    const projectId = 'a'.repeat(32);
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    setup({
      listChatSessions: async () => ({ items: [{ ...chat('a', 'Alpha'), projectId }] }),
      getChatMessages: async () => ({ messages: [
        { messageId: 'question', role: 'user', runId: 'run-1', content: question },
        { messageId: 'answer', role: 'assistant', runId: 'run-1', content: answer },
      ] }),
    }, false, '/', undefined, appearance);
    try {
      const user = (await screen.findByText(question)).closest('.chat-message-bubble')! as HTMLElement;
      const assistant = screen.getByText(answer).closest('.chat-message-bubble')! as HTMLElement;
      for (const [bubble, content] of [[user, question], [assistant, answer]] as const) {
        const copy = within(bubble).getByRole('button', { name: 'Copy message' });
        expect(copy).toBeEnabled();
        copy.focus();
        expect(copy).toHaveFocus();
        fireEvent.click(copy);
        await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(content));
        fireEvent.click(within(bubble).getByRole('button', { name: 'Remember in project' }));
        expect(await screen.findByRole('textbox', { name: 'Knowledge to save' })).toHaveValue(content);
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        fireEvent.click(within(bubble).getByRole('button', { name: 'Delete question and answer' }));
        expect(await screen.findByRole('dialog')).toHaveTextContent('Delete question and answer?');
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(screen.getByText(question)).toBeInTheDocument();
        expect(screen.getByText(answer)).toBeInTheDocument();
      }
    } finally { vi.unstubAllGlobals(); }
  });

  it.each([false, true])('localizes the project knowledge action and retains the source message (mobile=%s)', async (mobile) => {
    const projectId = 'a'.repeat(32);
    const saveProjectNote = vi.fn(async () => ({}));
    setup({ listChatSessions: async () => ({ items: [{ ...chat('a', 'Alpha'), projectId }] }), saveProjectNote }, mobile);
    await screen.findByText('Answer in a');
    expect(screen.getByRole('button', { name: 'Remember in project' })).toBeInTheDocument();
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    fireEvent.click(screen.getByRole('button', { name: 'Im Projekt merken' }));
    expect(screen.getByRole('textbox', { name: /Notiztitel/ })).toHaveValue('Projektwissen');
    expect(screen.getByRole('textbox', { name: /Zu speicherndes Wissen/ })).toHaveValue('Answer in a');
    fireEvent.click(screen.getByRole('button', { name: 'Wissen speichern' }));
    await waitFor(() => expect(saveProjectNote).toHaveBeenCalledWith(projectId, expect.objectContaining({ title: 'Projektwissen', content: 'Answer in a', chatSessionId: 'a', messageId: 'a' })));
  });

  it.each([false, true])('assigns the chat from its menu, independently of the selected chat (mobile=%s)', async (mobile) => {
    const project = { projectId: 'a'.repeat(32), name: 'Research', goal: '', instructions: '', archived: false,
      folderPath: 'Projects/' + 'a'.repeat(32), updatedAt: '2026-10-10T12:00:00Z', revision: 1 };
    const assignChatProject = vi.fn(async () => ({ ...chat('b', 'Beta'), projectId: project.projectId }));
    setup({ listProjects: async () => [project], assignChatProject }, mobile);
    await screen.findByText('Answer in a');
    if (mobile) fireEvent.click(screen.getByRole('button', { name: 'Select chat' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Beta' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Assign or change project' }));
    fireEvent.click(await screen.findByRole('combobox', { name: 'Project' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Research' }));
    const save = screen.getByRole('button', { name: 'Save assignment' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(assignChatProject).toHaveBeenCalledWith('agent', 'b', project.projectId));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Assign chat to project' })).not.toBeInTheDocument());
    expect(screen.getByTestId('chat-heading')).toHaveTextContent('Alpha');
    expect(screen.getByText('Answer in a')).toBeInTheDocument();
  });

  it('keeps an in-flight assignment scoped to its originating chat when selection changes', async () => {
    let resolve!: (value: ChatSessionRecord) => void;
    const project = { projectId: 'a'.repeat(32), name: 'Research', goal: '', instructions: '', archived: false,
      folderPath: 'Projects/' + 'a'.repeat(32), updatedAt: '2026-10-10T12:00:00Z', revision: 1 };
    const assignChatProject = vi.fn(() => new Promise<ChatSessionRecord>((done) => { resolve = done; }));
    setup({ listProjects: async () => [project], assignChatProject });
    await screen.findByText('Answer in a');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Alpha' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Assign or change project' }));
    fireEvent.click(await screen.findByRole('combobox', { name: 'Project' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Research' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save assignment' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save assignment' }));
    await waitFor(() => expect(assignChatProject).toHaveBeenCalledTimes(1));
    choose('Beta');
    await screen.findByText('Answer in b');
    resolve({ ...chat('a', 'Alpha'), projectId: project.projectId });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(assignChatProject).toHaveBeenCalledWith('agent', 'a', project.projectId);
    expect(screen.getByTestId('chat-heading')).toHaveTextContent('Beta');
  });

  it('opens the project chat link and keeps subsequent manual chat selection', async () => {
    setup({}, false, '/chats?agentId=agent&chatSessionId=b');
    await screen.findByText('Answer in b');
    choose('Alpha');
    await screen.findByText('Answer in a');
    expect(screen.queryByText('Answer in b')).not.toBeInTheDocument();
  });

  it('keeps drafts and transcripts separate and sends the selected session ID', async () => {
    const send = vi.fn(async () => ({}));
    setup({ sendChatMessage: send });
    await screen.findByText('Answer in a');
    fireEvent.change(screen.getByPlaceholderText('Message your agent…'), { target: { value: 'Draft Alpha' } });
    choose('Beta');
    await screen.findByText('Answer in b');
    expect(screen.queryByText('Answer in a')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Message your agent…')).toHaveValue('');
    fireEvent.change(screen.getByPlaceholderText('Message your agent…'), { target: { value: 'Message Beta' } });
    fireEvent.click(screen.getByLabelText('Send'));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ agentId: 'agent', chatSessionId: 'b', message: 'Message Beta', attachments: [] }));
    choose('Alpha');
    expect(screen.getByPlaceholderText('Message your agent…')).toHaveValue('Draft Alpha');
    expect(screen.queryByText('Message Beta')).not.toBeInTheDocument();
  });

  it('preserves selected attachments in the originating chat', async () => {
    setup();
    await screen.findByText('Answer in a');
    const file = new File(['notes'], 'alpha.md', { type: 'text/markdown' });
    fireEvent.drop(screen.getByTestId('chat-drop-target'), { dataTransfer: { types: ['Files'], files: [file] } });
    await screen.findByText('alpha.md');
    choose('Beta');
    await screen.findByText('Answer in b');
    expect(screen.queryByText('alpha.md')).not.toBeInTheDocument();
    choose('Alpha');
    await screen.findByText('alpha.md');
    fireEvent.click(screen.getByLabelText('Remove alpha.md'));
    expect(screen.queryByText('alpha.md')).not.toBeInTheDocument();
  });

  it('creates, renames and confirms deleting only the selected chat', async () => {
    const api = setup();
    await screen.findByText('Answer in a');
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    await screen.findByText('Answer in c');
    expect(api.createChatSession).toHaveBeenCalledWith('agent');
    fireEvent.click(screen.getByLabelText('Actions for New chat'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    fireEvent.change(await screen.findByLabelText('Chat name'), { target: { value: 'Named chat' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByLabelText('Actions for Named chat');
    await waitFor(() => expect(screen.queryByText('Rename chat')).not.toBeInTheDocument());
    expect(api.renameChatSession).toHaveBeenCalledWith('agent', 'c', 'Named chat');
    fireEvent.click(screen.getByLabelText('Actions for Named chat'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    expect(await screen.findByText('Delete “Named chat”?')).toBeInTheDocument();
    expect(api.deleteChatSession).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete chat' }));
    await waitFor(() => expect(api.deleteChatSession).toHaveBeenCalledWith('agent', 'c'));
    await screen.findByText('Answer in a');
    expect(screen.getByLabelText('Actions for Beta')).toBeInTheDocument();
  });

  it('shows a mobile picker and disables deletion of an active chat', async () => {
    setup({ listChatSessions: async () => ({ items: [chat('a', 'Alpha'), chat('b', 'Beta', true)] }) }, true);
    await screen.findByText('Answer in a');
    fireEvent.click(screen.getByLabelText('Select chat'));
    const drawer = await screen.findByRole('dialog');
    fireEvent.click(within(drawer).getByLabelText('Actions for Beta'));
    expect(await screen.findByRole('menuitem', { name: 'Delete' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Actions for Beta'));
    choose('Beta');
    await screen.findByText('Answer in b');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('closes and reopens the mobile picker without changing the selected session', async () => {
    setup({}, true);
    await screen.findByText('Answer in a');
    fireEvent.click(screen.getByRole('button', { name: 'Select chat' }));
    const drawer = await screen.findByRole('dialog', { name: 'Chats' });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close chat selection' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Select chat' })).toHaveTextContent('Alpha');
    fireEvent.click(screen.getByRole('button', { name: 'Select chat' }));
    expect(await screen.findByRole('dialog', { name: 'Chats' })).toBeInTheDocument();
  });

  it('remembers the opened chat and resolves it beyond the first list page', async () => {
    setup();
    await screen.findByText('Answer in a');
    choose('Beta');
    await screen.findByText('Answer in b');
    cleanup();
    const list = vi.fn(async (_agent: string, cursor?: string) => cursor
      ? { items: [chat('b', 'Beta')], nextCursor: null }
      : { items: [chat('a', 'Alpha')], nextCursor: 'page-two' });
    const result = setup({ listChatSessions: list });
    await screen.findByText('Answer in b');
    expect(list).toHaveBeenCalledWith('agent', 'page-two');
    expect(result.getChatMessages).not.toHaveBeenCalledWith('agent', 'a');
  });

  it('does not display a late response from a previous session', async () => {
    let finish!: (messages: unknown) => void;
    setup({ getChatMessages: async (_agent, id) => id === 'a' ? new Promise((resolve) => { finish = resolve; }) : [{ messageId: 'b', role: 'assistant', content: 'Beta response' }] });
    await screen.findByLabelText('Actions for Beta');
    choose('Beta');
    await screen.findByText('Beta response');
    finish([{ messageId: 'a', role: 'assistant', content: 'Late Alpha response' }]);
    await waitFor(() => expect(screen.queryByText('Late Alpha response')).not.toBeInTheDocument());
    choose('Alpha');
    await screen.findByText('Late Alpha response');
  });
});


const historyMessage = (id: number, tokens = 10) => ({ messageId: `history-${id}`, role: 'assistant', content: `History message ${id}`,
  chatHistoryInputTokens: tokens, chatHistoryInputTokenWarningThreshold: 100 });

function measureHistory() {
  const viewport = screen.getByLabelText('Conversation messages');
  Object.defineProperties(viewport, {
    clientHeight: { configurable: true, value: 200 },
    scrollHeight: { configurable: true, get: () => viewport.querySelectorAll('.chat-message-row').length * 100 },
    scrollTo: { configurable: true, value: vi.fn() },
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const index = Array.from(viewport.querySelectorAll('.chat-message-row')).indexOf(this);
    const top = index >= 0 ? index * 100 - viewport.scrollTop : 0;
    return { top, bottom: top + (index >= 0 ? 100 : 200), left: 0, right: 100, width: 100, height: 100, x: 0, y: top, toJSON: () => ({}) };
  });
  return viewport;
}

describe('chat history regressions', () => {
  it.each([false, true])('keeps one fill indicator across repeated chat and agent switches (mobile=%s)', async (mobile) => {
    const errors = vi.spyOn(console, 'error');
    setup({ listAgents: async () => [{ agentId: 'agent', displayName: 'Agent' }, { agentId: 'other', displayName: 'Other' }],
      getChatMessages: async (_agent, id) => [historyMessage(id === 'a' ? 1 : 2, id === 'a' ? 10 : 20)] }, mobile);
    await screen.findByText('History message 1');
    for (const title of ['Beta', 'Alpha', 'Beta', 'Alpha']) {
      fireEvent.click(screen.getByTestId('chat-context-usage'));
      expect(await screen.findByRole('dialog', { name: 'Chat usage' })).toBeInTheDocument();
      // Close before opening the mobile chat picker; session changes must still reset its state.
      if (mobile) fireEvent.click(screen.getByRole('button', { name: 'Close chat usage' }));
      if (mobile) fireEvent.click(screen.getByRole('button', { name: 'Select chat' }));
      choose(title);
      await screen.findByText(`History message ${title === 'Alpha' ? 1 : 2}`);
      expect(screen.getAllByTestId('chat-context-usage')).toHaveLength(1);
      expect(screen.getByTestId('chat-context-usage')).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByTestId('chat-context-usage').getAttribute('aria-label')).toContain(title === 'Alpha' ? '10 / 100' : '20 / 100');
    }
    for (const name of ['Other', 'Agent', 'Other', 'Agent']) {
      fireEvent.click(screen.getByRole('button', { name: `Select ${name}` }));
      await screen.findByText('History message 1');
      expect(screen.getAllByTestId('chat-context-usage')).toHaveLength(1);
    }
    expect(errors.mock.calls.flat().join(' ')).not.toMatch(/same key/);
  });

  it('loads older pages once, preserves the visible row, and retains fresh usage metrics', async () => {
    let resolve!: (value: unknown) => void;
    const get = vi.fn(async (_agent: string, _chat?: string, cursor?: string) => cursor
      ? new Promise((done) => { resolve = done; })
      : { items: [3, 4, 5, 6].map((id) => historyMessage(id)), nextCursor: 'older' });
    setup({ getChatMessages: get });
    await screen.findByText('History message 3');
    const viewport = measureHistory();
    viewport.scrollTop = 81;
    fireEvent.scroll(viewport);
    expect(get).toHaveBeenCalledTimes(1);
    viewport.scrollTop = 50;
    fireEvent.scroll(viewport);
    fireEvent.scroll(viewport);
    await screen.findByText('Loading older messages…');
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenLastCalledWith('agent', 'a', 'older');
    await act(async () => { resolve({ Items: [1, 2, 3].map((id) => historyMessage(id, 90)), NextCursor: null }); });
    await screen.findByText('History message 1');
    expect(viewport.scrollTop).toBe(250);
    expect(Array.from(viewport.querySelectorAll('.markdown-body')).map((row) => row.textContent?.trim())).toEqual([1, 2, 3, 4, 5, 6].map((id) => `History message ${id}`));
    expect(screen.getByTestId('chat-context-usage').getAttribute('aria-label')).toContain('10 / 100');
    viewport.scrollTop = 0;
    fireEvent.scroll(viewport);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('keeps loaded messages on failure and retries the same cursor explicitly', async () => {
    const get = vi.fn(async (_agent: string, _chat?: string, cursor?: string) => {
      if (cursor) throw new Error('Offline');
      return { messages: [3, 4, 5].map((id) => historyMessage(id)), nextCursor: 'older' };
    });
    setup({ getChatMessages: get });
    await screen.findByText('History message 3');
    const viewport = measureHistory();
    fireEvent.scroll(viewport);
    await screen.findByText('Older messages could not be loaded');
    expect(screen.getByText('History message 3')).toBeInTheDocument();
    fireEvent.scroll(viewport);
    expect(get).toHaveBeenCalledTimes(2);
    get.mockImplementation(async () => ({ messages: [historyMessage(1)], nextCursor: '' }));
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading older messages' }));
    await screen.findByText('History message 1');
    expect(get).toHaveBeenLastCalledWith('agent', 'a', 'older');
    expect(screen.queryByText('Older messages could not be loaded')).not.toBeInTheDocument();
  });

  it('fills a short viewport, stops at the final page, and does not load on inactive routes', async () => {
    const get = vi.fn(async (_agent: string, _chat?: string, cursor?: string) => cursor
      ? { items: [historyMessage(1)], nextCursor: null }
      : { items: [historyMessage(2)], nextCursor: 'older' });
    const view = setup({ getChatMessages: get });
    await screen.findByText('History message 2');
    const viewport = measureHistory();
    view.setActive(false);
    fireEvent.scroll(viewport);
    expect(get).toHaveBeenCalledTimes(1);
    view.setActive(true);
    await screen.findByText('History message 1');
    expect(get.mock.calls.filter((call) => call[2] === 'older')).toHaveLength(1);
  });

  it('does not mistake historical messages for confirmation or completion of a new request', async () => {
    const get = vi.fn(async (_agent: string, _chat?: string, cursor?: string) => cursor
      ? { items: [{ messageId: 'old-user', role: 'user', content: 'Repeat request' }, historyMessage(1)], nextCursor: null }
      : { items: [3, 4, 5].map((id) => historyMessage(id)), nextCursor: 'older' });
    setup({ getChatMessages: get, sendChatMessage: () => new Promise(() => {}), getChatActivity: async () => ({ state: 'thinking' }) });
    await screen.findByText('History message 3');
    fireEvent.change(screen.getByPlaceholderText('Message your agent…'), { target: { value: 'Repeat request' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('status', { name: 'Thinking' });
    fireEvent.scroll(measureHistory());
    await screen.findByText('History message 1');
    expect(screen.getAllByText('Repeat request')).toHaveLength(2);
    expect(screen.getByRole('status', { name: 'Thinking' })).toBeInTheDocument();
  });

  it('stops following a repeated cursor instead of requesting the same page indefinitely', async () => {
    const get = vi.fn(async (_agent: string, _chat?: string, cursor?: string) => ({
      items: (cursor ? [1, 2] : [3, 4, 5]).map((id) => historyMessage(id)), nextCursor: 'same',
    }));
    setup({ getChatMessages: get });
    await screen.findByText('History message 3');
    const viewport = measureHistory();
    fireEvent.scroll(viewport);
    await screen.findByText('History message 1');
    viewport.scrollTop = 0;
    fireEvent.scroll(viewport);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('keeps a delayed older page scoped to its chat', async () => {
    let resolve!: (value: unknown) => void;
    setup({ getChatMessages: async (_agent, id, cursor) => id === 'b' ? [historyMessage(9)]
      : cursor ? new Promise((done) => { resolve = done; })
      : { items: [3, 4, 5].map((value) => historyMessage(value)), nextCursor: 'older' } });
    await screen.findByText('History message 3');
    fireEvent.scroll(measureHistory());
    await screen.findByText('Loading older messages…');
    choose('Beta');
    await screen.findByText('History message 9');
    await act(async () => { resolve({ items: [historyMessage(1)], nextCursor: null }); });
    expect(screen.queryByText('History message 1')).not.toBeInTheDocument();
    expect(screen.getByText('History message 9')).toBeInTheDocument();
  });

  it('refreshes loaded pages from fresh cursors when new messages arrive, then drops cleared history', async () => {
    let refreshed = false;
    let cleared = false;
    const get = vi.fn(async (_agent: string, _chat?: string, cursor?: string) => {
      if (cleared) return { items: [], nextCursor: null };
      if (cursor) return { items: (refreshed ? [2, 3, 4] : [1, 2, 3]).map((id) => historyMessage(id)), nextCursor: null };
      return { items: (refreshed ? [5, 6, 7] : [4, 5, 6]).map((id) => historyMessage(id)), nextCursor: refreshed ? 'fresh' : 'older' };
    });
    const { client } = setup({ getChatMessages: get, clearChatHistory: async () => { cleared = true; } });
    await screen.findByText('History message 4');
    fireEvent.scroll(measureHistory());
    await screen.findByText('History message 1');
    refreshed = true;
    await act(async () => { await client.invalidateQueries({ queryKey: queryKeys.messages('agent') }); });
    await screen.findByText('History message 7');
    expect(get).toHaveBeenLastCalledWith('agent', 'a', 'fresh');
    expect(screen.getAllByText('History message 4')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Clear history' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Clear history' }));
    await screen.findByText('Start a conversation');
    expect(screen.queryByText('History message 2')).not.toBeInTheDocument();
  });
});
