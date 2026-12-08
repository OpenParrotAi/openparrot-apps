import { act } from 'react';
import { backendConnection } from '../lib/backendConnection';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { Notifications, notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ChatsPage, chatHistoryCompressionPollInterval, chatHistoryUsageFromMessages, chatHistoryUsageLabel, deletableChatPairIds, formatChatTime, isChatSelectableSkill, skillDescriptionPreview } from '../pages/ChatsPage';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi, type OpenParrotApi } from '../lib/ipc';
import { theme } from '../theme';
import { AuthProvider } from '../auth/AuthContext';
import { MemoryRouter } from 'react-router-dom';
import { queryKeys } from '../lib/query';
import { ConfirmationProvider } from '../components/ConfirmationProvider';
import type { ChatMessage } from '../types';
import { getLocalization, setLocalization } from '../localization/store';
import type { LocalizationPreferences } from '../localization/preferences';

const chatLocalization: LocalizationPreferences = { language: 'en', dateFormat: 'DD.MM.YYYY', numberLocale: 'en-US', hourCycle: 'h23', timeZone: 'UTC' };
beforeEach(() => setLocalization(chatLocalization));

const agents = [
  { agentId: 'alice', displayName: 'Alice', description: 'Research agent', kind: 'UserAgent', avatarUpdatedAt: 'v1' },
  { agentId: 'ops', displayName: 'Operations', kind: 'BackofficeAgent' },
  { agentId: 'legacy', displayName: 'Legacy helper' },
];

function renderChats(overrides: Partial<OpenParrotApi> = {}, initialAgentId?: string, mobileSurface = false, colorScheme: 'light' | 'dark' = 'dark') {
  installApi(createMockApi({
    listAgents: async () => agents,
    listSkills: async () => [],
    usageLimit: async () => ({ blocked: false }),
    getChatMessages: async () => [],
    fetchMedia: async () => ({}),
    ...overrides,
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const result = render(<MemoryRouter><MantineProvider theme={theme} forceColorScheme={colorScheme}><Notifications /><QueryClientProvider client={client}><ConfirmationProvider><AuthProvider><ChatsPage initialAgentId={initialAgentId} mobileSurface={mobileSurface} /></AuthProvider></ConfirmationProvider></QueryClientProvider></MantineProvider></MemoryRouter>);
  return { ...result, client };
}

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  notifications.clean();
  installApi(tauriApi);
  setLocalization(chatLocalization);
});

describe('ChatsPage', () => {
  it('updates the chat usage tooltip when language changes without losing the draft', async () => {
    renderChats({ getChatMessages: async () => [{ messageId: 'usage', role: 'assistant', content: 'Usage context', chatHistoryInputTokens: 50000, chatHistoryInputTokenWarningThreshold: 80000 }] });
    const indicator = await screen.findByLabelText('Context: 50,000 / 80,000 input tokens (63%). Open chat usage.');
    const composer = screen.getByPlaceholderText('Message your agent…');
    fireEvent.change(composer, { target: { value: 'Keep my draft' } });
    act(() => setLocalization({ ...getLocalization(), language: 'de', numberLocale: 'de-DE' }));
    expect(indicator).toHaveAccessibleName('Kontext: 50.000 / 80.000 Eingabe-Token (63 %). Chatnutzung öffnen.');
    expect(composer).toHaveValue('Keep my draft');
  });

  it('serializes rapid agent order saves while showing the latest order immediately', async () => {
    let finishFirst!: () => void;
    const saveAgentOrder = vi.fn().mockImplementationOnce(() => new Promise<void>((resolve) => { finishFirst = resolve; })).mockResolvedValue(undefined);
    renderChats({ getAgentOrder: async () => ['alice', 'legacy'], saveAgentOrder });
    const selector = await screen.findByRole('group', { name: 'Select agent' });
    fireEvent.keyDown(within(selector).getByRole('button', { name: 'Move Alice' }), { key: 'ArrowRight', altKey: true });
    await waitFor(() => expect(saveAgentOrder).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(within(selector).getByRole('button', { name: 'Move Alice' }), { key: 'ArrowLeft', altKey: true });
    await waitFor(() => expect(within(selector).getAllByRole('button', { name: /^Select / }).map((item) => item.getAttribute('aria-label'))).toEqual(['Select Alice', 'Select Legacy helper']));
    expect(saveAgentOrder).toHaveBeenCalledTimes(1);
    await act(async () => finishFirst());
    await waitFor(() => expect(saveAgentOrder).toHaveBeenCalledTimes(2));
    expect(saveAgentOrder.mock.calls).toEqual([[['legacy', 'alice']], [['alice', 'legacy']]]);
  });

  it('discards queued order writes after leaving the account view', async () => {
    let finishFirst!: () => void;
    const saveAgentOrder = vi.fn().mockImplementationOnce(() => new Promise<void>((resolve) => { finishFirst = resolve; })).mockResolvedValue(undefined);
    const { unmount } = renderChats({ getAgentOrder: async () => ['alice', 'legacy'], saveAgentOrder });
    await screen.findByRole('group', { name: 'Select agent' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Move Alice' }), { key: 'ArrowRight', altKey: true });
    await waitFor(() => expect(saveAgentOrder).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Move Alice' }), { key: 'ArrowLeft', altKey: true });
    unmount();
    await act(async () => finishFirst());
    expect(saveAgentOrder).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('places the title left and chat controls in the right-hand heading group (mobile=%s)', async (mobile) => {
    const project = { projectId: 'a'.repeat(32), name: 'My Research', goal: '', instructions: '', archived: false,
      folderPath: 'Projects/' + 'a'.repeat(32), updatedAt: '2026-10-10T12:00:00Z', revision: 1 };
    const clearChatHistory = vi.fn(async () => ({}));
    const deleteChatSession = vi.fn(async () => ({}));
    renderChats({ listProjects: async () => [project], clearChatHistory, deleteChatSession,
      listChatSessions: async (agentId) => ({ items: [{ chatSessionId: `default-${agentId}`, agentId, title: 'Named conversation', projectId: project.projectId,
        createdAt: '2026-10-10T12:00:00Z', lastActivityAt: '2026-10-10T12:00:00Z', isWorking: false, hasPendingQuestion: false }] }),
    }, undefined, mobile);
    const badge = await screen.findByRole('link', { name: 'Open project My Research' });
    const heading = screen.getByTestId('chat-heading');
    const actions = heading.querySelector('.content-heading__actions')! as HTMLElement;
    expect(heading.querySelector('.content-heading__title')).toHaveTextContent('Named conversation');
    expect(actions).toContainElement(screen.getByTestId('chat-context-usage'));
    expect(actions).toContainElement(screen.getByRole('button', { name: 'Clear history' }));
    expect(actions).toContainElement(badge);
    expect(actions).toContainElement(screen.getByRole('button', { name: 'Unlink from project My Research' }));
    expect(screen.queryByRole('button', { name: 'Change project' })).not.toBeInTheDocument();
    fireEvent.click(within(actions).getByRole('button', { name: 'Clear history' }));
    const confirmation = await screen.findByRole('dialog');
    expect(clearChatHistory).not.toHaveBeenCalled();
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Clear history' }));
    await waitFor(() => expect(clearChatHistory).toHaveBeenCalledWith('alice', 'default-alice'));
    expect(deleteChatSession).not.toHaveBeenCalled();
    expect(heading.querySelector('.content-heading__title')).toHaveTextContent('Named conversation');
  });

  it.each([false, true])('retains a newer draft and loaded conversation after an unconfirmed send (mobile=%s)', async (mobile) => {
    let rejectSend!: (reason: unknown) => void;
    let unavailable = false;
    const sendChatMessage = vi.fn(() => new Promise<unknown>((_resolve, reject) => { rejectSend = reject; }));
    const { client } = renderChats({
      sendChatMessage,
      getChatMessages: async () => {
        if (unavailable) throw { code: 'network_error', message: 'The OpenParrot service could not be reached.' };
        return [{ messageId: 'answer-1', role: 'assistant', content: 'Previously loaded answer' }];
      },
    }, undefined, mobile);
    const composer = await screen.findByPlaceholderText('Message your agent…');
    await screen.findByText('Previously loaded answer');
    fireEvent.change(composer, { target: { value: 'First request' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(sendChatMessage).toHaveBeenCalledOnce());
    fireEvent.change(composer, { target: { value: 'My newer draft' } });
    unavailable = true;
    await act(async () => { rejectSend({ code: 'network_error', message: 'The OpenParrot service could not be reached.' }); });
    expect(composer).toHaveValue('My newer draft');
    expect(composer).toBeEnabled();
    expect(screen.getByText('First request')).toBeInTheDocument();
    expect(screen.getByText('Previously loaded answer')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(screen.queryByText('Message not sent')).not.toBeInTheDocument();
    unavailable = false;
    await act(async () => {
      backendConnection.probe({ state: 'reachable' }, backendConnection.begin());
      await client.invalidateQueries();
    });
    expect(composer).toHaveValue('My newer draft');
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    expect(sendChatMessage).toHaveBeenCalledOnce();
  });

  it('identifies only unique persisted pairs in the loaded message page', () => {
    const pair: ChatMessage[] = [
      { messageId: 'q', runId: 'run', role: 'user', kind: 'User' },
      { messageId: 'a', runId: 'run', role: 'assistant', kind: 'Assistant' },
    ];
    expect([...deletableChatPairIds(pair)]).toEqual(['q', 'a']);
    expect(deletableChatPairIds(pair, true).size).toBe(0);
    expect(deletableChatPairIds([...pair, { messageId: 'extra', runId: 'run', role: 'assistant' }]).size).toBe(0);
    expect(deletableChatPairIds([pair[0]!]).size).toBe(0);
    expect(deletableChatPairIds([{ ...pair[0], optimistic: true }, pair[1]!]).size).toBe(0);
  });

  it('copies a desktop bubble and confirms deletion of its complete pair', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    let messages: ChatMessage[] = [
      { messageId: 'q', runId: 'run', role: 'user', kind: 'User', content: 'Question' },
      { messageId: 'a', runId: 'run', role: 'assistant', kind: 'Assistant', content: 'Answer' },
    ];
    const remove = vi.fn(async () => { messages = []; });
    renderChats({ getChatMessages: async () => ({ items: messages }), deleteChatMessagePair: remove });
    await screen.findByText('Answer');
    expect(screen.getAllByRole('button', { name: 'Copy message' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Delete question and answer' })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Copy message' })[1]!);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Answer'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete question and answer' })[0]!);
    expect(await screen.findByText('Delete question and answer?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete question and answer' })[1]!);
    fireEvent.click(screen.getByRole('button', { name: 'Delete both messages' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('alice', 'default-alice', 'a'));
    await waitFor(() => expect(screen.queryByText('Answer')).not.toBeInTheDocument());
  });

  it('shows failures and hides message actions on mobile', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: vi.fn(async () => { throw new Error('Clipboard denied'); }),
    } });
    const pair = [
      { messageId: 'q', runId: 'run', role: 'user', kind: 'User', content: 'Question' },
      { messageId: 'a', runId: 'run', role: 'assistant', kind: 'Assistant', content: 'Answer' },
    ];
    const remove = vi.fn(async () => { throw new Error('Deletion denied'); });
    const view = renderChats({ getChatMessages: async () => pair, deleteChatMessagePair: remove });
    await screen.findByText('Answer');
    fireEvent.click(screen.getAllByRole('button', { name: 'Copy message' })[0]!);
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete question and answer' })[0]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete both messages' }));
    expect((await screen.findAllByText('Something went wrong. Please try again.')).length).toBeGreaterThan(0);
    expect(screen.getByText('Answer')).toBeInTheDocument();
    expect(screen.getByText('Answer')).toBeInTheDocument();
    view.unmount();
    renderChats({ getChatMessages: async () => pair }, undefined, true);
    await screen.findByText('Answer');
    expect(screen.queryByRole('button', { name: 'Copy message' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete question and answer' })).not.toBeInTheDocument();
  });
  it('polls compression status only while an operation is active', () => {
    expect(chatHistoryCompressionPollInterval(null)).toBe(false);
    expect(chatHistoryCompressionPollInterval({ status: 'Succeeded' })).toBe(false);
    expect(chatHistoryCompressionPollInterval({ Status: 'Failed' })).toBe(false);
    expect(chatHistoryCompressionPollInterval({ status: 'Queued' })).toBe(10_000);
    expect(chatHistoryCompressionPollInterval({ Status: 'Running' })).toBe(10_000);
  });

  it('calculates rounded and clamped chat context usage', () => {
    const normal = chatHistoryUsageFromMessages([{ chatHistoryInputTokens: 50_000, chatHistoryInputTokenWarningThreshold: 80_000 }]);
    expect(normal).toMatchObject({ inputTokens: 50_000, warningThreshold: 80_000, percent: 63, progress: 62.5, warn: false });
    expect(chatHistoryUsageLabel(normal!)).toBe('Context: 50,000 / 80,000 input tokens (63%)');

    expect(chatHistoryUsageFromMessages([{ chatHistoryInputTokens: 100_000, chatHistoryInputTokenWarningThreshold: 80_000 }])).toMatchObject({ percent: 125, progress: 100 });
    expect(chatHistoryUsageFromMessages([{
      chatHistoryInputTokens: 4_000,
      chatHistoryInputTokenWarningThreshold: 80_000,
      chatHistoryInputTokensProvenance: 'EstimatedAfterCompression',
    }])).toBeNull();
    expect(chatHistoryUsageFromMessages([{ chatHistoryInputTokens: 100, chatHistoryInputTokenWarningThreshold: 0 }])).toBeNull();
    expect(chatHistoryUsageFromMessages([{ content: 'No metrics' }])).toBeNull();
  });

  it('shows context usage beside memory and a server-controlled warning', async () => {
    renderChats({ getChatMessages: async () => [{
      messageId: 'm1', role: 'assistant', content: 'Large response',
      chatHistoryInputTokens: 100_000, chatHistoryInputTokenWarningThreshold: 80_000,
      warnForChatHistorySize: true,
    }] });

    const indicator = await screen.findByLabelText('Context: 100,000 / 80,000 input tokens (125%). Open chat usage.');
    expect(indicator).toHaveAttribute('data-warning', 'true');
    expect(within(indicator).getByText('125%')).toBeInTheDocument();
    expect(screen.getByLabelText('Agent memory')).toBeInTheDocument();
    expect(screen.getByText('Chat history may need a refresh')).toBeInTheDocument();
    expect(screen.getByText(/100,000 input tokens - threshold 80,000/)).toBeInTheDocument();
  });

  it('confirms compression and locks only the active agent controls', async () => {
    const startCompression = vi.fn(async () => ({ status: 'Queued' }));
    renderChats({
      getChatMessages: async () => [{
        messageId: 'm1', role: 'assistant', content: 'Measured',
        chatHistoryInputTokens: 50_000, chatHistoryInputTokenWarningThreshold: 80_000,
      }],
      getChatHistoryCompression: async (selectedAgentId) => selectedAgentId === 'alice' ? { status: 'Running' } : null,
      startChatHistoryCompression: startCompression,
    });

    expect(await screen.findByText('Compressing chat history…')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Compressing chat history…')).toBeDisabled();
    expect(screen.getByLabelText('Attach files')).toBeDisabled();
    expect(screen.getByLabelText('Clear history')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Select Legacy helper' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Select Legacy helper' }));
    expect(await screen.findByPlaceholderText('Message your agent…')).toBeEnabled();
    expect(startCompression).not.toHaveBeenCalled();
  });

  it('asks for confirmation before starting compression', async () => {
    const startCompression = vi.fn(async () => ({ status: 'Queued' }));
    renderChats({
      getChatMessages: async () => [{
        messageId: 'm1', role: 'assistant', content: 'Measured',
        chatHistoryInputTokens: 50_000, chatHistoryInputTokenWarningThreshold: 80_000,
      }],
      getChatHistoryCompression: async () => null,
      startChatHistoryCompression: startCompression,
    });

    const indicator = await screen.findByLabelText('Context: 50,000 / 80,000 input tokens (63%). Open chat usage.');
    fireEvent.click(indicator);
    fireEvent.click(await screen.findByRole('button', { name: 'Compress chat history' }));
    expect(await screen.findByText(/latest four user-led turns remain verbatim/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(startCompression).not.toHaveBeenCalled();

    fireEvent.click(indicator);
    fireEvent.click(await screen.findByRole('button', { name: 'Compress chat history' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Compress' }));
    await waitFor(() => expect(startCompression).toHaveBeenCalledWith('alice', 'default-alice'));
    expect(await screen.findByText('Chat-history compression started.')).toBeInTheDocument();
  });

  it('shows a neutral indicator without metrics and does not use message count warnings', async () => {
    renderChats({ getChatMessages: async () => Array.from({ length: 181 }, (_, index) => ({ messageId: `m${index}`, role: 'assistant', content: `Message ${index}` })) });

    await screen.findByText('Message 180');
    expect(within(screen.getByTestId('chat-context-usage')).getByText('—')).toBeInTheDocument();
    expect(screen.queryByText('Chat history may need a refresh')).not.toBeInTheDocument();
    expect(screen.queryByText(/This conversation is long/)).not.toBeInTheDocument();
  });

  it('shows a neutral indicator until observed metrics return after compression', async () => {
    let messages = [{
      messageId: 'm1', role: 'assistant', content: 'Compressed',
      chatHistoryInputTokens: 4_000, chatHistoryInputTokenWarningThreshold: 80_000,
      chatHistoryInputTokensProvenance: 'EstimatedAfterCompression', warnForChatHistorySize: true,
    }];
    const { client } = renderChats({ getChatMessages: async () => messages });

    await screen.findByText('Compressed');
    expect(within(screen.getByTestId('chat-context-usage')).getByText('—')).toBeInTheDocument();
    expect(screen.queryByText('Chat history may need a refresh')).not.toBeInTheDocument();

    messages = [{
      messageId: 'm2', role: 'assistant', content: 'Observed',
      chatHistoryInputTokens: 11_200, chatHistoryInputTokenWarningThreshold: 80_000,
      chatHistoryInputTokensProvenance: 'Observed', warnForChatHistorySize: false,
    }];
    await client.invalidateQueries({ queryKey: queryKeys.messages('alice') });

    expect(await screen.findByLabelText('Context: 11,200 / 80,000 input tokens (14%). Open chat usage.')).toBeInTheDocument();
  });

  it('clears the context measurement when switching to an agent without metrics', async () => {
    renderChats({ getChatMessages: async (selectedAgentId) => selectedAgentId === 'alice' ? [{
      messageId: 'm1', role: 'assistant', content: 'Measured',
      chatHistoryInputTokens: 50_000, chatHistoryInputTokenWarningThreshold: 80_000,
    }] : [] });

    expect(await screen.findByLabelText('Context: 50,000 / 80,000 input tokens (63%). Open chat usage.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Select Legacy helper' }));
    expect(await screen.findByLabelText('Open chat usage. Context measurement unavailable.')).toBeInTheDocument();
  });

  it('consumes the shared activity cache without owning feed polling', async () => {
    const listPendingQuestions = vi.fn(async () => ({ questions: [] }));
    const listNotifications = vi.fn(async () => ({ notifications: [], unreadCount: 0 }));
    renderChats({ listPendingQuestions, listNotifications });

    await screen.findByRole('group', { name: 'Select agent' });
    expect(listPendingQuestions).not.toHaveBeenCalled();
    expect(listNotifications).not.toHaveBeenCalled();
  });

  it('shows only assigned UserAgent and legacy agents and rejects an external Backoffice selection', async () => {
    renderChats({}, 'ops');
    const selector = await screen.findByRole('group', { name: 'Select agent' });
    expect(within(selector).getByRole('button', { name: 'Select Alice' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(selector).getByRole('button', { name: 'Select Legacy helper' })).toBeInTheDocument();
    expect(screen.queryByText('Operations')).not.toBeInTheDocument();
  });

  it('refreshes both directions of an agent kind change and falls back to an eligible agent', async () => {
    let currentAgents = [
      { agentId: 'alice', displayName: 'Alice', kind: 'UserAgent' },
      { agentId: 'ops', displayName: 'Operations', kind: 'BackofficeAgent' },
    ];
    const { client } = renderChats({ listAgents: async () => currentAgents });
    const selector = await screen.findByRole('group', { name: 'Select agent' });
    expect(within(selector).getByRole('button', { name: 'Select Alice' })).toHaveAttribute('aria-pressed', 'true');

    currentAgents = [
      { agentId: 'alice', displayName: 'Alice', kind: 'BackofficeAgent' },
      { agentId: 'ops', displayName: 'Operations', kind: 'UserAgent' },
    ];
    await client.invalidateQueries({ queryKey: queryKeys.agents });

    await waitFor(() => expect(within(selector).getByRole('button', { name: 'Select Operations' })).toHaveAttribute('aria-pressed', 'true'));
    expect(within(selector).queryByRole('button', { name: 'Select Alice' })).not.toBeInTheDocument();
  });

  it('shows loading only while manually refreshing agents and chat sessions', async () => {
    const chatSessionsPage = {
      items: [{ chatSessionId: 'default-alice', agentId: 'alice', title: 'Previous chat', createdAt: new Date().toISOString(), lastActivityAt: new Date().toISOString(), isWorking: false, hasPendingQuestion: false }],
    };
    let resolveAgentsRefresh!: (value: typeof agents) => void;
    let resolveSessionsRefresh!: (value: typeof chatSessionsPage) => void;
    const listAgents = vi.fn()
      .mockResolvedValueOnce(agents)
      .mockImplementationOnce(() => new Promise<typeof agents>((resolve) => { resolveAgentsRefresh = resolve; }));
    const listChatSessions = vi.fn()
      .mockResolvedValueOnce(chatSessionsPage)
      .mockImplementationOnce(() => new Promise<typeof chatSessionsPage>((resolve) => { resolveSessionsRefresh = resolve; }));
    renderChats({ listAgents, listChatSessions });

    await screen.findByRole('group', { name: 'Select agent' });
    await waitFor(() => expect(listChatSessions).toHaveBeenCalledTimes(1));
    const refreshButton = screen.getByRole('button', { name: 'Refresh' });
    fireEvent.click(refreshButton);

    await waitFor(() => expect(listAgents).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(listChatSessions).toHaveBeenCalledTimes(2));
    expect(refreshButton).toHaveAttribute('data-loading');
    expect(listChatSessions).toHaveBeenLastCalledWith('alice', undefined);
    await act(async () => {
      resolveAgentsRefresh(agents);
      resolveSessionsRefresh(chatSessionsPage);
    });
    await waitFor(() => expect(refreshButton).not.toHaveAttribute('data-loading'));
  });

  it('does not show loading while chat sessions refresh in the background', async () => {
    const chatSessionsPage = {
      items: [{ chatSessionId: 'default-alice', agentId: 'alice', title: 'Previous chat', createdAt: new Date().toISOString(), lastActivityAt: new Date().toISOString(), isWorking: false, hasPendingQuestion: false }],
    };
    let resolveBackgroundRefresh!: (value: typeof chatSessionsPage) => void;
    const listChatSessions = vi.fn()
      .mockResolvedValueOnce(chatSessionsPage)
      .mockImplementationOnce(() => new Promise<typeof chatSessionsPage>((resolve) => { resolveBackgroundRefresh = resolve; }));
    const { client } = renderChats({ listChatSessions });

    await screen.findByRole('group', { name: 'Select agent' });
    await waitFor(() => expect(listChatSessions).toHaveBeenCalledTimes(1));
    const backgroundRefresh = client.refetchQueries({ predicate: (query) => query.queryKey[0] === 'chat-sessions' });
    await waitFor(() => expect(listChatSessions).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: 'Refresh' })).not.toHaveAttribute('data-loading');
    await act(async () => {
      resolveBackgroundRefresh(chatSessionsPage);
      await backgroundRefresh;
    });
  });

  it('loads the secure agent order and persists handle keyboard reordering locally', async () => {
    const saveAgentOrder = vi.fn(async () => undefined);
    renderChats({ getAgentOrder: async () => ['legacy', 'alice'], saveAgentOrder });
    const selector = await screen.findByRole('group', { name: 'Select agent' });
    expect(within(selector).getAllByRole('button', { name: /^Select / }).map((option) => option.getAttribute('aria-label'))).toEqual(['Select Legacy helper', 'Select Alice']);
    fireEvent.keyDown(within(selector).getByRole('button', { name: 'Move Alice' }), { key: 'ArrowLeft', altKey: true });
    await waitFor(() => expect(saveAgentOrder).toHaveBeenCalledWith(['alice', 'legacy']));
    expect(within(selector).getAllByRole('button', { name: /^Select / }).map((option) => option.getAttribute('aria-label'))).toEqual(['Select Alice', 'Select Legacy helper']);
  });

  it('retains the reordered agents and warns when secure persistence fails', async () => {
    renderChats({ getAgentOrder: async () => ['alice', 'legacy'], saveAgentOrder: async () => { throw new Error('Vault locked'); } });
    const selector = await screen.findByRole('group', { name: 'Select agent' });
    fireEvent.keyDown(within(selector).getByRole('button', { name: 'Move Legacy helper' }), { key: 'ArrowLeft', altKey: true });
    await waitFor(() => expect(within(selector).getAllByRole('button', { name: /^Select / }).map((option) => option.getAttribute('aria-label'))).toEqual(['Select Legacy helper', 'Select Alice']));
    expect(await screen.findByText('Agent order not saved')).toBeInTheDocument();
    expect(screen.getByText('Something went wrong. Please try again.')).toBeInTheDocument();
  });

  it('renders authenticated agent avatars in the selector and assistant replies', async () => {
    const fetchMedia = vi.fn(async () => ({ mediaType: 'image/png', base64Data: 'aW1hZ2U=', sizeBytes: 5 }));
    renderChats({ fetchMedia, getChatMessages: async () => [{ messageId: 'm1', role: 'assistant', content: 'Hello' }] });
    await waitFor(() => expect(screen.getAllByAltText('Alice avatar').length).toBeGreaterThanOrEqual(2));
    expect(fetchMedia).toHaveBeenCalledWith('/api/agents/alice/avatar', 'alice-avatar');
  });

  it('renders the authenticated user avatar for user messages', async () => {
    const fetchMedia = vi.fn(async (path: string) => path === '/api/users/me/avatar'
      ? { mediaType: 'image/png', base64Data: 'dXNlcg==', sizeBytes: 4 }
      : {});
    renderChats({ fetchMedia, getChatMessages: async () => [{ messageId: 'm1', role: 'user', content: 'Hello' }] });

    expect(await screen.findByAltText('You avatar')).toBeInTheDocument();
    expect(fetchMedia).toHaveBeenCalledWith('/api/users/me/avatar', 'user-avatar');
  });

  it.each([
    [false, 'dark'], [false, 'light'], [true, 'dark'], [true, 'light'],
  ] as const)('shows bubble roles, avatars, and date/time (mobile=%s, theme=%s)', async (mobile, colorScheme) => {
    const createdAt = '2026-08-08T17:21:00Z';
    renderChats({ fetchMedia: async () => ({ mediaType: 'image/png', base64Data: 'aW1hZ2U=', sizeBytes: 5 }), getChatMessages: async () => [
      { messageId: 'assistant', role: 'assistant', content: 'Agent answer', CreatedAt: createdAt },
      { messageId: 'user', role: 'user', content: 'User question', RequestedAt: createdAt },
    ] }, undefined, mobile, colorScheme);
    await screen.findByText('Agent answer');
    await waitFor(() => expect(screen.getByText('Agent answer').closest('.chat-message-row')).not.toBeNull());
    const assistant = screen.getByText('Agent answer');
    const assistantRow = assistant.closest('.chat-message-row');
    expect(assistantRow).toHaveClass('chat-message-row--assistant');
    expect(assistant.closest('.chat-message-bubble')).toHaveClass('chat-message-bubble--assistant');
    await waitFor(() => expect(assistantRow?.firstElementChild?.querySelector('img')).toHaveAttribute('alt', 'Alice avatar'));
    expect(within(assistantRow as HTMLElement).getByLabelText('Message date and time 08.08.2026 17:21')).toHaveTextContent('08.08.2026 17:21');
    const user = screen.getByText('User question');
    const userRow = user.closest('.chat-message-row');
    expect(userRow).toHaveClass('chat-message-row--user');
    expect(user.closest('.chat-message-bubble')).toHaveClass('chat-message-bubble--user');
    await waitFor(() => expect(userRow?.lastElementChild?.querySelector('img')).toHaveAttribute('alt', 'You avatar'));
    expect(within(userRow as HTMLElement).getByLabelText('Message date and time 08.08.2026 17:21')).toHaveTextContent('08.08.2026 17:21');
  });

  it.each([false, true])('updates bubble date/time from profile preferences without losing the draft (mobile=%s)', async (mobile) => {
    renderChats({ getChatMessages: async () => [{ messageId: 'dated', role: 'assistant', content: 'Dated answer', timestamp: '2026-10-27T23:30:00Z' }] }, undefined, mobile);
    expect(await screen.findByLabelText('Message date and time 27.10.2026 23:30')).toHaveTextContent('27.10.2026 23:30');
    const composer = screen.getByPlaceholderText('Message your agent…');
    fireEvent.change(composer, { target: { value: 'Keep this draft' } });
    act(() => setLocalization({ ...chatLocalization, dateFormat: 'MM/DD/YYYY', hourCycle: 'h12', timeZone: 'Europe/Berlin' }));
    expect(screen.getByLabelText('Message date and time 10/28/2026 12:30 AM')).toHaveTextContent('10/28/2026 12:30 AM');
    act(() => setLocalization({ ...chatLocalization, language: 'de', timeZone: 'Europe/Berlin' }));
    expect(screen.getByLabelText('Nachrichtendatum und -uhrzeit 28.10.2026 00:30')).toHaveTextContent('28.10.2026 00:30');
    expect(composer).toHaveValue('Keep this draft');
  });

  it('renders escaped assistant line endings as visible chat line breaks', async () => {
    renderChats({ getChatMessages: async () => [{
      messageId: 'assistant-lines',
      role: 'assistant',
      content: '**Cisco advisory**\\n**Relevance:** Critical\\n**Action:** Update immediately',
    }] });

    const relevance = await screen.findByText('Relevance:');
    const markdown = relevance.closest('.markdown-body');
    expect(markdown).not.toBeNull();
    expect(markdown?.textContent).not.toContain('\\n');
    expect(markdown?.querySelectorAll('br')).toHaveLength(2);
    expect(screen.getByText('Action:')).toBeInTheDocument();
  });

  it('accepts every supported timestamp alias', () => {
    const value = '2026-08-08T09:05:00Z';
    for (const key of ['timestamp', 'Timestamp', 'createdAt', 'CreatedAt', 'requestedAt', 'RequestedAt']) {
      expect(formatChatTime({ [key]: value })).toBe('08.08.2026 09:05');
    }
    for (const raw of [undefined, null, '', '  ', 'not-a-date', 123]) {
      expect(formatChatTime({ CreatedAt: raw } as ChatMessage)).toBe('—');
    }
  });

  it.each([
    ['DD.MM.YYYY', '08.08.2026'], ['DD/MM/YYYY', '08/08/2026'],
    ['MM/DD/YYYY', '08/08/2026'], ['YYYY-MM-DD', '2026-08-08'],
  ] as const)('uses the selected %s date format', (dateFormat, expected) => {
    setLocalization({ ...chatLocalization, dateFormat });
    expect(formatChatTime({ timestamp: '2026-08-08T09:05:00Z' })).toBe(`${expected} 09:05`);
  });

  it('stages dropped files using the same in-memory attachment flow', async () => {
    renderChats();
    const target = await screen.findByTestId('chat-drop-target');
    const file = new File(['hello'], 'notes.md', { type: 'text/markdown' });
    const transfer = { types: ['Files'], files: [file], dropEffect: 'none' };
    fireEvent.dragEnter(target, { dataTransfer: transfer });
    expect(screen.getByText('Drop files to attach')).toBeInTheDocument();
    fireEvent.drop(target, { dataTransfer: transfer });
    expect(await screen.findByText('notes.md')).toBeInTheDocument();
    expect(screen.queryByText('Drop files to attach')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Remove notes.md'));
    expect(screen.queryByText('notes.md')).not.toBeInTheDocument();

    const outsideDrop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(outsideDrop, 'dataTransfer', { value: transfer });
    expect(window.dispatchEvent(outsideDrop)).toBe(false);
  });

  it('sends on plain desktop Enter and uses Cmd/Ctrl+Enter for line breaks at the selection', async () => {
    const sendChatMessage = vi.fn(async () => ({ requestId: 'enter' }));
    renderChats({ sendChatMessage });
    const composer = await screen.findByPlaceholderText<HTMLTextAreaElement>('Message your agent…');
    fireEvent.change(composer, { target: { value: 'One replace Two' } });
    composer.setSelectionRange(3, 12);
    expect(fireEvent.keyDown(composer, { key: 'Enter', ctrlKey: true })).toBe(false);
    expect(composer).toHaveValue('One\nTwo');
    expect(composer.selectionStart).toBe(4);
    composer.setSelectionRange(7, 7);
    expect(fireEvent.keyDown(composer, { key: 'Enter', metaKey: true })).toBe(false);
    expect(composer.selectionStart).toBe(8);
    fireEvent.change(composer, { target: { value: `${composer.value}Three` } });
    expect(fireEvent.keyDown(composer, { key: 'Enter', shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(composer, { key: 'Enter', isComposing: true })).toBe(true);
    expect(fireEvent.keyDown(composer, { key: 'Enter', keyCode: 229 })).toBe(true);
    expect(fireEvent.keyDown(composer, { key: 'Enter', repeat: true })).toBe(false);
    expect(sendChatMessage).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(composer, { key: 'Enter' })).toBe(false);
    await waitFor(() => expect(sendChatMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'One\nTwo\nThree' })));
    expect(screen.queryByText(/Cmd\/Ctrl \+ Enter/)).not.toBeInTheDocument();
  });

  it('leaves Enter to the mobile keyboard and keeps the send action available', async () => {
    const sendChatMessage = vi.fn(async () => ({ requestId: 'mobile' }));
    renderChats({ sendChatMessage }, undefined, true);
    const composer = await screen.findByPlaceholderText('Message your agent…');
    fireEvent.change(composer, { target: { value: 'Mobile draft' } });
    expect(fireEvent.keyDown(composer, { key: 'Enter' })).toBe(true);
    expect(sendChatMessage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(sendChatMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'Mobile draft' })));
  });

  it('renders Wiki links in the actual conversation', async () => {
    renderChats({ getChatMessages: async () => [{ messageId: 'wiki', role: 'assistant', content: 'See [[user-stories/roadmap.md]].' }] });
    expect(await screen.findByRole('link', { name: 'user-stories/roadmap.md' })).toHaveAttribute('href', '/vault?vaultPath=user-stories%2Froadmap.md');
  });

  it('keeps the drop overlay stable across nested drag events and rejects files over 5 MB', async () => {
    renderChats();
    const target = await screen.findByTestId('chat-drop-target');
    const transfer = { types: ['Files'], files: [] as File[], dropEffect: 'none' };
    fireEvent.dragEnter(target, { dataTransfer: transfer });
    fireEvent.dragEnter(target, { dataTransfer: transfer });
    fireEvent.dragLeave(target, { dataTransfer: transfer });
    expect(screen.getByText('Drop files to attach')).toBeInTheDocument();
    fireEvent.dragLeave(target, { dataTransfer: transfer });
    expect(screen.queryByText('Drop files to attach')).not.toBeInTheDocument();

    const oversized = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'too-large.pdf', { type: 'application/pdf' });
    fireEvent.drop(target, { dataTransfer: { ...transfer, files: [oversized] } });
    expect(await screen.findByText('Attachments may not exceed 5 MB.')).toBeInTheDocument();
    expect(screen.queryByText('too-large.pdf')).not.toBeInTheDocument();
  });

  it('shows 100 characters of normalized skill description and inserts the skill', async () => {
    const description = `  ${'a'.repeat(60)}\n${'b'.repeat(50)}  `;
    renderChats({ listSkills: async () => [{ name: 'summarize', description, skillType: 'UserSkill', availability: 'Global' }] });
    await screen.findByRole('group', { name: 'Select agent' });
    fireEvent.click(await screen.findByLabelText('Insert skill'));
    expect(await screen.findByText(skillDescriptionPreview(description))).toBeInTheDocument();
    fireEvent.click(screen.getByText('summarize'));
    expect(screen.getByPlaceholderText('Message your agent…')).toHaveValue('/summarize ');
  });

  it('prepends each selected skill without replacing earlier skill commands', async () => {
    renderChats({ listSkills: async () => [
      { name: 'research', skillType: 'UserSkill', availability: 'Global' },
      { name: 'summarize', skillType: 'UserSkill', availability: 'Global' },
    ] });
    await screen.findByRole('group', { name: 'Select agent' });
    const composer = await screen.findByPlaceholderText('Message your agent…');
    fireEvent.change(composer, { target: { value: 'Review the report' } });

    fireEvent.click(await screen.findByLabelText('Insert skill'));
    fireEvent.click(await screen.findByText('research'));
    expect(composer).toHaveValue('/research Review the report');

    fireEvent.click(await screen.findByLabelText('Insert skill'));
    fireEvent.click(await screen.findByText('summarize'));
    expect(composer).toHaveValue('/summarize /research Review the report');
  });

  it('searches and scrolls long desktop skill and workflow invocation menus', async () => {
    const skills = Array.from({ length: 8 }, (_, index) => ({ name: index === 7 ? 'quarterly-summary' : `skill-${index + 1}`, skillType: 'UserSkill', availability: 'Global' }));
    const workflows = Array.from({ length: 8 }, (_, index) => ({ shortName: `workflow-${index + 1}`, name: index === 7 ? 'Quarterly reporting' : `Workflow ${index + 1}` }));
    renderChats({ invocationCatalog: async () => ({ skills, workflows }) });
    await screen.findByRole('group', { name: 'Select agent' });

    fireEvent.click(await screen.findByLabelText('Insert skill'));
    const skillSearch = await screen.findByRole('textbox', { name: 'Search skills' });
    expect(screen.getByText('quarterly-summary').closest('.desktop-chat-invocation-list')).not.toBeNull();
    fireEvent.change(skillSearch, { target: { value: 'summary' } });
    expect(screen.getByText('quarterly-summary')).toBeInTheDocument();
    expect(screen.queryByText('skill-1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('quarterly-summary'));
    expect(screen.getByPlaceholderText('Message your agent…')).toHaveValue('/quarterly-summary ');

    fireEvent.click(await screen.findByLabelText('Insert workflow'));
    const workflowSearch = await screen.findByRole('textbox', { name: 'Search workflows' });
    expect(screen.getByText('Quarterly reporting').closest('.desktop-chat-invocation-list')).not.toBeNull();
    fireEvent.change(workflowSearch, { target: { value: 'report' } });
    expect(screen.getByText('Quarterly reporting')).toBeInTheDocument();
    expect(screen.queryByText('Workflow 1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Quarterly reporting'));
    expect(screen.getByPlaceholderText('Message your agent…')).toHaveValue('/workflow workflow-8 ');
  });

  it('groups the three desktop composer actions behind one mobile plus button', async () => {
    renderChats({
      invocationCatalog: async () => ({
        skills: [{ name: 'summarize', description: 'Summarize a document', skillType: 'UserSkill', availability: 'Global' }],
        workflows: [{ shortName: 'research', name: 'Research workflow' }],
      }),
    }, undefined, true);
    await screen.findByRole('group', { name: 'Select agent' });

    expect(await screen.findByLabelText('Chat actions')).toBeInTheDocument();
    expect(screen.queryByLabelText('Attach files')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Insert skill')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Insert workflow')).not.toBeInTheDocument();

    fireEvent.click(await screen.findByLabelText('Chat actions'));
    const actions = await screen.findByRole('dialog');
    expect(within(actions).getByRole('button', { name: /Attach files/ })).toBeInTheDocument();
    expect(within(actions).getByRole('button', { name: /Insert skill/ })).toBeInTheDocument();
    expect(within(actions).getByRole('button', { name: /Insert workflow/ })).toBeInTheDocument();

    fireEvent.click(within(actions).getByRole('button', { name: /Insert skill/ }));
    fireEvent.click(await within(actions).findByRole('button', { name: /summarize/ }));
    expect(screen.getByPlaceholderText('Message your agent…')).toHaveValue('/summarize ');
  });

  it('keeps long mobile invocation lists in a dedicated scrollable region', async () => {
    const skills = Array.from({ length: 30 }, (_, index) => ({ name: `skill-${index + 1}`, skillType: 'UserSkill', availability: 'Global' }));
    renderChats({ invocationCatalog: async () => ({ skills, workflows: [] }) }, undefined, true);
    await screen.findByRole('group', { name: 'Select agent' });

    fireEvent.click(await screen.findByLabelText('Chat actions'));
    const actions = await screen.findByRole('dialog');
    fireEvent.click(within(actions).getByRole('button', { name: /Insert skill/ }));
    const search = await within(actions).findByRole('textbox', { name: 'Search skills' });
    const list = await within(actions).findByText('skill-30');
    expect(list.closest('.mobile-chat-invocation-list')).not.toBeNull();
    fireEvent.change(search, { target: { value: '30' } });
    expect(within(actions).queryByText('skill-1')).not.toBeInTheDocument();

    fireEvent.click(list);
    expect(screen.getByPlaceholderText('Message your agent…')).toHaveValue('/skill-30 ');
  });

  it('searches long mobile workflow invocation lists by name and command', async () => {
    const workflows = Array.from({ length: 8 }, (_, index) => ({ shortName: `workflow-${index + 1}`, name: index === 7 ? 'Quarterly reporting' : `Workflow ${index + 1}` }));
    renderChats({ invocationCatalog: async () => ({ skills: [], workflows }) }, undefined, true);
    await screen.findByRole('group', { name: 'Select agent' });

    fireEvent.click(await screen.findByLabelText('Chat actions'));
    const actions = await screen.findByRole('dialog');
    fireEvent.click(within(actions).getByRole('button', { name: /Insert workflow/ }));
    const search = await within(actions).findByRole('textbox', { name: 'Search workflows' });
    fireEvent.change(search, { target: { value: 'report' } });
    const selected = await within(actions).findByText('Quarterly reporting');
    expect(selected.closest('.mobile-chat-invocation-list')).not.toBeNull();
    expect(within(actions).queryByText('Workflow 1')).not.toBeInTheDocument();

    fireEvent.click(selected);
    expect(screen.getByPlaceholderText('Message your agent…')).toHaveValue('/workflow workflow-8 ');
  });

  it('loads mobile skills and workflows from the shared lists when the agent catalog is unavailable', async () => {
    renderChats({
      invocationCatalog: async () => { throw new Error('Catalog endpoint unavailable'); },
      listSkills: async () => [{ name: 'fallback-skill', skillType: 'UserSkill', availability: 'Global' }],
      listWorkflows: async () => [{ shortName: 'fallback-workflow', name: 'Fallback workflow' }],
    }, undefined, true);
    await screen.findByRole('group', { name: 'Select agent' });

    fireEvent.click(await screen.findByLabelText('Chat actions'));
    const actions = await screen.findByRole('dialog');
    fireEvent.click(within(actions).getByRole('button', { name: /Insert skill/ }));
    expect(await within(actions).findByRole('button', { name: /fallback-skill/ })).toBeInTheDocument();

    fireEvent.click(within(actions).getByRole('button', { name: /Chat actions/ }));
    fireEvent.click(within(actions).getByRole('button', { name: /Insert workflow/ }));
    expect(await within(actions).findByRole('button', { name: /Fallback workflow/ })).toBeInTheDocument();
    expect(within(actions).queryByText(/could not be loaded/i)).not.toBeInTheDocument();
  });

  it('shows only global user skills and user skills created by the signed-in user', async () => {
    renderChats({ listSkills: async () => [
      { name: 'global-user-skill', skillType: 'UserSkill', availability: 'Global', ownerUserId: 'someone-else' },
      { name: 'my-user-skill', skillType: 'UserSkill', availability: 'User', ownerUserId: 'user-1' },
      { name: 'other-user-skill', skillType: 'UserSkill', availability: 'User', ownerUserId: 'user-2' },
      { name: 'global-agent-skill', skillType: 'AgentSkill', availability: 'Global', ownerUserId: 'user-1' },
      { name: 'missing-metadata' },
    ] });
    await screen.findByRole('group', { name: 'Select agent' });
    fireEvent.click(await screen.findByLabelText('Insert skill'));

    expect(await screen.findByText('global-user-skill')).toBeInTheDocument();
    expect(screen.getByText('my-user-skill')).toBeInTheDocument();
    expect(screen.queryByText('other-user-skill')).not.toBeInTheDocument();
    expect(screen.queryByText('global-agent-skill')).not.toBeInTheDocument();
    expect(screen.queryByText('missing-metadata')).not.toBeInTheDocument();
  });

  it('refreshes skill and workflow selections when the invocation catalog is invalidated', async () => {
    let catalog = {
      skills: [{ name: 'old-skill', skillType: 'UserSkill', availability: 'Global' }],
      workflows: [{ shortName: 'old-workflow', name: 'Old workflow' }],
    };
    const invocationCatalog = vi.fn(async () => catalog);
    const { client } = renderChats({ invocationCatalog });
    await screen.findByRole('group', { name: 'Select agent' });

    fireEvent.click(await screen.findByLabelText('Insert skill'));
    expect(await screen.findByText('old-skill')).toBeInTheDocument();
    fireEvent.click(await screen.findByLabelText('Insert workflow'));
    expect(await screen.findByText('Old workflow')).toBeInTheDocument();

    catalog = {
      skills: [{ name: 'new-skill', skillType: 'UserSkill', availability: 'Global' }],
      workflows: [{ shortName: 'new-workflow', name: 'New workflow' }],
    };
    await client.invalidateQueries({ queryKey: queryKeys.invocationCatalog() });

    await waitFor(() => expect(invocationCatalog).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByLabelText('Insert skill'));
    expect(await screen.findByText('new-skill')).toBeInTheDocument();
    expect(screen.queryByText('old-skill')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByLabelText('Insert workflow'));
    expect(await screen.findByText('New workflow')).toBeInTheDocument();
    expect(screen.queryByText('Old workflow')).not.toBeInTheDocument();
  });

  it('shows invocation-catalog failures instead of a compatibility empty state', async () => {
    renderChats({
      invocationCatalog: async () => { throw new Error('Catalog unavailable'); },
      listSkills: async () => { throw new Error('Skills unavailable'); },
      listWorkflows: async () => { throw new Error('Workflows unavailable'); },
    });
    await screen.findByRole('group', { name: 'Select agent' });

    fireEvent.click(await screen.findByLabelText('Insert workflow'));

    expect(await screen.findByText('Workflows could not be loaded: Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.queryByText('No workflows are compatible with this agent')).not.toBeInTheDocument();
  });

  it('keeps the empty state mounted while a background message refresh is pending', async () => {
    let resolveRefresh: ((value: unknown) => void) | undefined;
    const getChatMessages = vi.fn()
      .mockResolvedValueOnce([])
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRefresh = resolve; }));
    const { client } = renderChats({ getChatMessages });
    expect(await screen.findByText('Start a conversation')).toBeInTheDocument();
    const refresh = client.refetchQueries({ queryKey: ['messages', 'alice'] });
    await waitFor(() => expect(getChatMessages).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Start a conversation')).toBeInTheDocument();
    resolveRefresh?.([]);
    await refresh;
    expect(screen.getByText('Start a conversation')).toBeInTheDocument();
  });

  it('allows sending when conversation refresh fails', async () => {
    const sendChatMessage = vi.fn(async () => ({ requestId: 'request-1' }));
    renderChats({
      getChatMessages: async () => { throw new Error('Sync unavailable'); },
      sendChatMessage,
    });

    const composer = await screen.findByPlaceholderText('Message your agent…');
    expect(await screen.findByText('Conversation refresh failed: Something went wrong. Please try again.')).toBeInTheDocument();
    fireEvent.change(composer, { target: { value: 'Hello from the app' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(sendChatMessage).toHaveBeenCalledWith({
      agentId: 'alice',
      chatSessionId: 'default-alice',
      message: 'Hello from the app',
      attachments: [],
    }));
    await waitFor(() => expect(composer).toHaveValue(''));
  });

  it('renders a sent message and Thinking immediately before native sending completes', async () => {
    let finishSend: (() => void) | undefined;
    const sendChatMessage = vi.fn(() => new Promise<unknown>((resolve) => { finishSend = () => resolve({ requestId: 'request-1' }); }));
    renderChats({ sendChatMessage });
    const composer = await screen.findByPlaceholderText('Message your agent…');
    fireEvent.change(composer, { target: { value: 'Start immediately' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(screen.getByText('Start immediately')).toBeInTheDocument();
    const activity = screen.getByRole('status', { name: 'Thinking' });
    expect(activity.closest('.chat-activity-bubble')).toBeInTheDocument();
    expect(activity.closest('.chat-message-row')).toBe(screen.getByText('Start immediately').closest('.chat-message-row')?.nextElementSibling);
    expect(activity.closest('.chat-message-row')?.querySelector('.mantine-Avatar-root')).toBeInTheDocument();
    expect(composer).toHaveValue('');
    expect(screen.queryByText('Syncing conversation…')).not.toBeInTheDocument();
    finishSend?.();
    await waitFor(() => expect(sendChatMessage).toHaveBeenCalledTimes(1));
  });

  it.each([{ surface: 'desktop', mobile: false }, { surface: 'mobile', mobile: true }])('shows model and tool activity in a new final bubble on $surface and clears it when new agent output arrives', async ({ mobile }) => {
    const chat = { chatSessionId: 'default-alice', agentId: 'alice', title: 'Chat', createdAt: '2026-09-26T10:00:00Z', lastActivityAt: '2026-09-26T10:00:00Z', isWorking: true, hasPendingQuestion: false };
    let messages: ChatMessage[] = [
      { messageId: 'answer-1', role: 'assistant', content: 'Previous answer', timestamp: '2026-09-26T10:00:00Z' },
      { messageId: 'user-1', role: 'user', content: 'Next task', timestamp: '2026-09-26T10:01:00Z' },
    ];
    const { client } = renderChats({
      listChatSessions: async () => ({ items: [chat] }),
      getChatMessages: async () => messages,
      getChatActivity: async () => ({ state: 'thinking', runId: 'run-1' }),
    }, undefined, mobile);
    const thinking = await screen.findByRole('status', { name: 'Thinking' });
    expect(thinking.closest('.chat-activity-bubble')).toBeInTheDocument();
    expect(thinking.closest('.chat-message-row')).toBe(screen.getByText('Next task').closest('.chat-message-row')?.nextElementSibling);
    expect(screen.getByText('Previous answer').closest('.chat-message-bubble')).not.toContainElement(thinking);
    expect(thinking).toHaveAttribute('role', 'status');

    client.setQueryData(queryKeys.chatActivity('alice', 'default-alice', 'https://openparrot.test:user-1'), { state: 'tool', runId: 'run-1', toolName: 'web_search' });
    expect(await screen.findByRole('status', { name: 'web_search' })).toBeInTheDocument();
    client.setQueryData(queryKeys.chatActivity('alice', 'default-alice', 'https://openparrot.test:user-1'), { state: 'thinking', runId: 'run-1' });
    expect(await screen.findByRole('status', { name: 'Thinking' })).toBeInTheDocument();

    messages = [...messages, { messageId: 'question-1', role: 'assistant', kind: 'AgentQuestion', content: 'A question', timestamp: '2026-09-26T10:02:00Z' }];
    await client.invalidateQueries({ queryKey: queryKeys.messages('alice', 'default-alice', 'https://openparrot.test:user-1') });
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Thinking' })).not.toBeInTheDocument());
    messages = [...messages.slice(0, 2), { messageId: 'answer-2', role: 'assistant', content: 'Final answer', timestamp: '2026-09-26T10:02:00Z' }];
    await client.invalidateQueries({ queryKey: queryKeys.messages('alice', 'default-alice', 'https://openparrot.test:user-1') });
    expect(await screen.findByText('Final answer')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Thinking' })).not.toBeInTheDocument();
  });

  it('does not carry delayed activity from another chat into the selected chat', async () => {
    const chats = ['alpha', 'beta'].map((id) => ({ chatSessionId: id, agentId: 'alice', title: id, createdAt: '2026-09-26T10:00:00Z', lastActivityAt: '2026-09-26T10:00:00Z', isWorking: true, hasPendingQuestion: false }));
    let resolveAlpha: ((value: { state: 'tool'; toolName: string }) => void) | undefined;
    const getChatActivity = vi.fn(async (_agent: string, id: string) => id === 'alpha'
      ? new Promise<{ state: 'tool'; toolName: string }>((resolve) => { resolveAlpha = resolve; })
      : { state: 'tool' as const, toolName: 'beta_tool' });
    const { client } = renderChats({
      listChatSessions: async () => ({ items: chats }),
      getChatMessages: async (_agent, id) => [{ messageId: `${id}-user`, role: 'user', content: `Message in ${id}` }],
      getChatActivity,
    });
    await screen.findByText('Message in alpha');
    await waitFor(() => expect(getChatActivity).toHaveBeenCalledWith('alice', 'alpha'));
    fireEvent.click(screen.getByText('beta').closest('.chat-session-select')!);
    expect(await screen.findByRole('status', { name: 'beta_tool' })).toBeInTheDocument();
    resolveAlpha?.({ state: 'tool', toolName: 'alpha_tool' });
    await waitFor(() => expect(client.getQueryData(queryKeys.chatActivity('alice', 'alpha', 'https://openparrot.test:user-1'))).toMatchObject({ toolName: 'alpha_tool' }));
    expect(screen.queryByRole('status', { name: 'alpha_tool' })).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'beta_tool' })).toBeInTheDocument();
  });

  it('keeps Thinking when activity belongs to an older run', async () => {
    const getChatActivity = vi.fn(async () => ({ state: 'tool' as const, toolName: 'web_search', runId: 'old-run', runCreatedAt: '2000-01-01T00:00:00Z' }));
    const { client } = renderChats({ getChatActivity, sendChatMessage: () => new Promise(() => {}) });
    const composer = await screen.findByPlaceholderText('Message your agent…');
    fireEvent.change(composer, { target: { value: 'Start a new task' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(getChatActivity).toHaveBeenCalled());
    await waitFor(() => expect(client.getQueryData(queryKeys.chatActivity('alice', 'default-alice', 'https://openparrot.test:user-1'))).toMatchObject({ runId: 'old-run' }));
    expect(screen.getByRole('status', { name: 'Thinking' })).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'web_search' })).not.toBeInTheDocument();
  });

  it.each(['idle', 'waiting'] as const)('clears the activity icon when the current run becomes %s without an answer', async (state) => {
    const chat = { chatSessionId: 'default-alice', agentId: 'alice', title: 'Chat', createdAt: '2026-09-26T10:00:00Z', lastActivityAt: '2026-09-26T10:00:00Z', isWorking: true, hasPendingQuestion: false };
    const { client } = renderChats({
      listChatSessions: async () => ({ items: [chat] }),
      getChatMessages: async () => [{ messageId: 'user-1', role: 'user', content: 'Work on this' }],
      getChatActivity: async () => ({ state: 'thinking', runId: 'run-1' }),
    });
    expect(await screen.findByRole('status', { name: 'Thinking' })).toBeInTheDocument();
    client.setQueryData(queryKeys.chatActivity('alice', 'default-alice', 'https://openparrot.test:user-1'), { state, runId: 'run-1' });
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Thinking' })).not.toBeInTheDocument());
  });

  it('keeps the thinking icon when an older backend has no activity endpoint', async () => {
    const chat = { chatSessionId: 'default-alice', agentId: 'alice', title: 'Chat', createdAt: '2026-09-26T10:00:00Z', lastActivityAt: '2026-09-26T10:00:00Z', isWorking: true, hasPendingQuestion: false };
    const getChatActivity = vi.fn(async () => { throw { status: 404, message: 'Not found' }; });
    renderChats({
      listChatSessions: async () => ({ items: [chat] }),
      getChatMessages: async () => [{ messageId: 'user-1', role: 'user', content: 'Work on this' }],
      getChatActivity,
    });
    expect(await screen.findByRole('status', { name: 'Thinking' })).toBeInTheDocument();
    await waitFor(() => expect(getChatActivity).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('status', { name: 'Thinking' })).toBeInTheDocument();
  });

  it('replaces the activity icon with a persisted terminal failure message', async () => {
    let messages: ChatMessage[] = [];
    const getChatMessages = vi.fn(async () => messages);
    renderChats({
      getChatMessages,
      sendChatMessage: async () => {
        messages = [
          { messageId: 'user-1', role: 'user', kind: 'User', content: 'Complete this task' },
          { messageId: 'failure-1', role: 'assistant', kind: 'Assistant', content: 'The model provider rejected the request, so the agent could not complete it.' },
        ];
        return { requestId: 'request-1' };
      },
    });
    const composer = await screen.findByPlaceholderText('Message your agent…');
    expect(await screen.findByText('Start a conversation')).toBeInTheDocument();
    await waitFor(() => expect(getChatMessages).toHaveBeenCalledTimes(1));
    fireEvent.change(composer, { target: { value: 'Complete this task' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(screen.getByRole('status', { name: 'Thinking' })).toBeInTheDocument();

    await waitFor(() => expect(getChatMessages).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/model provider rejected the request/i)).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Thinking' })).not.toBeInTheDocument();
  });

  it('shows a scroll-to-bottom control only when more than 80px from the bottom', async () => {
    renderChats({ getChatMessages: async () => [{ messageId: 'm1', role: 'assistant', content: 'First message' }] });
    await screen.findByText('First message');
    const viewport = await screen.findByLabelText('Conversation messages');
    const scrollTo = vi.fn(({ top }: ScrollToOptions) => {
      viewport.scrollTop = Math.min(top ?? 0, viewport.scrollHeight - viewport.clientHeight);
    });
    Object.defineProperties(viewport, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1000 },
      scrollTop: { configurable: true, value: 550, writable: true },
      scrollTo: { configurable: true, value: scrollTo },
    });

    fireEvent.scroll(viewport);
    expect(screen.queryByRole('button', { name: 'Scroll to bottom' })).not.toBeInTheDocument();

    viewport.scrollTop = 500;
    fireEvent.scroll(viewport);
    const button = screen.getByRole('button', { name: 'Scroll to bottom' });
    expect(button.parentElement?.closest('.chat-scroll-to-bottom')).toContainElement(button);

    fireEvent.click(button);
    expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'smooth' });
    expect(viewport.scrollTop).toBe(600);
    expect(screen.queryByRole('button', { name: 'Scroll to bottom' })).not.toBeInTheDocument();
  });

  it('preserves an older reading position on refresh and follows updates from the bottom', async () => {
    let messages = [{ messageId: 'm1', role: 'assistant', content: 'First message' }];
    const { client } = renderChats({ getChatMessages: async () => messages });
    await screen.findByText('First message');
    const viewport = await screen.findByLabelText('Conversation messages');
    const scrollTo = vi.fn();
    Object.defineProperties(viewport, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1000 },
      scrollTop: { configurable: true, value: 200, writable: true },
      scrollTo: { configurable: true, value: scrollTo },
    });

    fireEvent.scroll(viewport);
    expect(screen.getByRole('button', { name: 'Scroll to bottom' })).toBeInTheDocument();
    scrollTo.mockClear();
    messages = [...messages, { messageId: 'm2', role: 'assistant', content: 'Second message' }];
    await client.invalidateQueries({ queryKey: queryKeys.messages('alice') });

    expect(scrollTo).not.toHaveBeenCalled();
    expect(viewport.scrollTop).toBe(200);

    viewport.scrollTop = 600;
    fireEvent.scroll(viewport);
    scrollTo.mockClear();
    messages = [...messages, { messageId: 'm3', role: 'assistant', content: 'Third message' }];
    await client.invalidateQueries({ queryKey: queryKeys.messages('alice') });

    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'smooth' }));
  });

  it('removes a failed optimistic bubble and restores its complete draft', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-27T23:30:00Z'));
    renderChats({ sendChatMessage: async () => { throw new Error('Service unavailable'); } });
    const composer = await screen.findByPlaceholderText('Message your agent…');
    fireEvent.change(composer, { target: { value: 'Please retry this' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByText('Please retry this')).toBeInTheDocument();
    expect(screen.getByLabelText('Message date and time 27.10.2026 23:30')).toBeInTheDocument();
    await waitFor(() => expect(composer).toHaveValue('Please retry this'));
    expect(screen.queryByText('Please retry this', { selector: '.markdown-body *' })).not.toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Thinking' })).not.toBeInTheDocument();
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
  });

  it.each([false, true])('dates structured inline questions and submitted responses (mobile=%s)', async (mobile) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-27T23:30:00Z'));
    const answerQuestion = vi.fn(async () => ({}));
    const content = JSON.stringify({
      questionId: 'question-1',
      runId: 'run-1',
      askingAgentId: 'researcher',
      askingAgentDisplayName: 'Researcher',
      ownerAgentId: 'alice',
      questions: [{ header: 'Meal', question: 'What should we cook?', type: 'single', options: [{ label: 'Pasta', description: 'Quick dinner' }], allowCustom: true }],
    });
    renderChats({
      getChatMessages: async () => [{ messageId: 'question-message', role: 'assistant', kind: 'AgentQuestion', content, timestamp: '2026-08-08T08:52:00Z' }],
      fetchMedia: async () => ({ mediaType: 'image/png', base64Data: 'aW1hZ2U=', sizeBytes: 5 }),
      answerQuestion,
    }, undefined, mobile);

    expect(await screen.findByText('AGENT QUESTION · RESEARCHER')).toBeInTheDocument();
    expect(screen.getByLabelText('Message date and time 08.08.2026 08:52')).toBeInTheDocument();
    expect(await screen.findByAltText('Researcher avatar')).toBeInTheDocument();
    expect(screen.getByText('Quick dinner')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Pasta'));
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }));
    await waitFor(() => expect(answerQuestion).toHaveBeenCalledWith({
      questionId: 'question-1',
      runId: 'run-1',
      answers: [{ questionIndex: 0, selectedLabels: ['Pasta'], customText: null }],
    }));
    expect(await screen.findByText('ANSWERED QUESTION · RESEARCHER')).toBeInTheDocument();
    expect(screen.getByText('SUBMITTED RESPONSE')).toBeInTheDocument();
    expect(screen.getByText('Meal: Pasta')).toBeInTheDocument();
    const response = screen.getByText('SUBMITTED RESPONSE').closest('.chat-message-bubble');
    expect(within(response as HTMLElement).getByLabelText('Message date and time 27.10.2026 23:30')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Thinking' })).toBeInTheDocument();
  });

  it('renders a question appended to assistant Markdown without exposing its JSON', async () => {
    const payload = JSON.stringify({
      questionId: 'mobile-question',
      runId: 'mobile-run',
      questions: [{
        header: 'Mobile role',
        question: 'Which mobile tasks are important?',
        type: 'multiple',
        options: [
          { label: 'Chat with agents', description: 'Ask questions and review results' },
          { label: 'Handle notifications', description: 'Answer approval requests' },
        ],
        allowCustom: true,
      }, {
        header: 'Notes',
        question: 'Anything else for mobile?',
        type: 'open',
      }],
    });
    renderChats({
      getChatMessages: async () => [{
        messageId: 'mixed-question',
        role: 'assistant',
        content: `OpenParrotAI is an **office assistant**.\n\n${payload}`,
      }],
    });

    expect(await screen.findByText('AGENT QUESTION · AGENT')).toBeInTheDocument();
    expect(screen.getByText('office assistant')).toBeInTheDocument();
    expect(screen.getByText('Which mobile tasks are important?')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '1/2' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '2/2' })).toBeInTheDocument();
    expect(screen.queryByText('Anything else for mobile?')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Chat with agents')).toBeInTheDocument();
    expect(screen.queryByText(/"questionId"/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '2/2' }));
    expect(screen.getByText('Anything else for mobile?')).toBeInTheDocument();
    expect(screen.queryByText('Which mobile tasks are important?')).not.toBeInTheDocument();
  });

  it('opens agent memory in Document mode and saves the existing payload shape', async () => {
    const saveAgentMemory = vi.fn(async () => ({}));
    renderChats({ getAgentMemory: async () => ({ memory: '# Remember this' }), saveAgentMemory });
    await screen.findByRole('group', { name: 'Select agent' });
    fireEvent.click(screen.getByLabelText('Agent memory'));
    expect(await screen.findByRole('textbox', { name: 'Agent memory Markdown editor' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Agent memory Markdown editor' })).toHaveTextContent('Remember this');
    expect(screen.getByRole('radio', { name: 'Document' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Save memory' }));
    await waitFor(() => expect(saveAgentMemory).toHaveBeenCalledWith('alice', '# Remember this'));
  });

  it('keeps agent memory open and preserves its content when saving fails', async () => {
    renderChats({
      getAgentMemory: async () => ({ memory: '# Important context' }),
      saveAgentMemory: async () => { throw new Error('Memory service unavailable'); },
    });
    await screen.findByRole('group', { name: 'Select agent' });
    fireEvent.click(screen.getByLabelText('Agent memory'));
    const editor = await screen.findByRole('textbox', { name: 'Agent memory Markdown editor' });
    await waitFor(() => expect(editor).toHaveTextContent('Important context'));
    fireEvent.click(screen.getByRole('button', { name: 'Save memory' }));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Agent memory Markdown editor' })).toHaveTextContent('Important context');
  });
});

describe('isChatSelectableSkill', () => {
  it('requires UserSkill and applies ownership only to User availability', () => {
    expect(isChatSelectableSkill({ name: 'global', skillType: 'UserSkill', availability: 'Global', ownerUserId: 'other' }, 'me')).toBe(true);
    expect(isChatSelectableSkill({ name: 'mine', skillType: 'UserSkill', availability: 'User', ownerUserId: 'me' }, 'me')).toBe(true);
    expect(isChatSelectableSkill({ name: 'other', skillType: 'UserSkill', availability: 'User', ownerUserId: 'other' }, 'me')).toBe(false);
    expect(isChatSelectableSkill({ name: 'agent', skillType: 'AgentSkill', availability: 'Global', ownerUserId: 'me' }, 'me')).toBe(false);
  });
});
