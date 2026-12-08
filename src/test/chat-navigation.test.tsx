import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ChatSessions, useChatSessions } from '../components/ChatSessions';
import { ConfirmationProvider } from '../components/ConfirmationProvider';
import { theme } from '../theme';
import { installApi, tauriApi, type OpenParrotApi } from '../lib/ipc';
import { createMockApi } from '../lib/mockApi';
import { backendConnection } from '../lib/backendConnection';
import { chatGroupKey, chatNavigationGroups } from '../lib/chatNavigation';
import { getLocalization, setLocalization } from '../localization/store';
import type { ChatNavigationGroup, ChatNavigationMove, ChatNavigationGroupUpdate, ChatSessionListOptions, ChatSessionRecord } from '../types';
import type { Project } from '../lib/projects';

const notice = vi.hoisted(() => vi.fn());
vi.mock('../lib/notifications', () => ({ notifications: { show: notice } }));
const p2 = '2'.repeat(32), p10 = 'a'.repeat(32);
const project = (projectId: string, name: string, archived = false): Project => ({ projectId, name, archived, goal: '', instructions: '', folderPath: `projects/${projectId}`, revision: 1, updatedAt: '2026-10-13T10:00:00Z' });
const chat = (chatSessionId: string, title: string, projectId: string | null = p2): ChatSessionRecord => ({ chatSessionId, title, projectId, agentId: 'agent', createdAt: '2026-10-13T10:00:00Z', lastActivityAt: '2026-10-13T10:00:00Z', isWorking: false, hasPendingQuestion: false });
const group = (groupKey: string, count: number, collapsed: boolean | null = null): ChatNavigationGroup => ({ groupKey, projectId: groupKey === 'unassigned' ? null : groupKey, totalCount: count, matchingCount: count, collapsed, manualOrder: false, revision: 0 });

function setup({ mobile = false, linkedChat, overrides = {}, records = [chat('a', 'Alpha'), chat('b', 'Beta'), chat('c', 'Gamma', p10), chat('u', 'Loose', null)], pageSize = 30, collapsed = {} }: {
  mobile?: boolean; linkedChat?: string; overrides?: Partial<OpenParrotApi>; records?: ChatSessionRecord[]; pageSize?: number; collapsed?: Record<string, boolean>;
} = {}) {
  const settings = new Map<string, ChatNavigationGroup>();
  for (const record of records) {
    const key = chatGroupKey(record);
    settings.set(key, group(key, records.filter((row) => chatGroupKey(row) === key).length, collapsed[key] ?? null));
  }
  const listChatSessions = vi.fn(async (_agent: string, cursor?: string, options?: ChatSessionListOptions) => {
    if (!options) return { items: records.slice(0, 30) };
    const saved = settings.get(options.groupKey)!;
    if (saved.revision !== options.revision) throw { code: 'http_error', status: 409 };
    const rows = records.filter((row) => chatGroupKey(row) === options.groupKey && (!options.search || row.title.toLowerCase().includes(options.search.toLowerCase())));
    const start = Number(cursor ?? '0');
    return { items: rows.slice(start, start + pageSize), nextCursor: start + pageSize < rows.length ? String(start + pageSize) : null };
  });
  const listChatNavigation = vi.fn(async (_agent: string, search = '') => [...settings.values()].map((saved) => ({ ...saved,
    matchingCount: records.filter((row) => chatGroupKey(row) === saved.groupKey && row.title.toLowerCase().includes(search.toLowerCase())).length })));
  const updateChatNavigation = vi.fn(async (_agent: string, key: string, request: ChatNavigationGroupUpdate) => {
    const saved = settings.get(key)!;
    if (request.revision !== saved.revision) throw { code: 'http_error', status: 409 };
    if (request.collapsed !== undefined) saved.collapsed = request.collapsed;
    if (request.resetOrder) saved.manualOrder = false;
    saved.revision++;
    return { ...saved };
  });
  const moveChatNavigation = vi.fn(async (_agent: string, key: string, request: ChatNavigationMove) => {
    const saved = settings.get(key)!;
    const from = records.findIndex((row) => row.chatSessionId === request.chatSessionId);
    let to = request.placement === 'up' ? from - 1 : request.placement === 'down' ? from + 1
      : records.findIndex((row) => row.chatSessionId === request.targetChatSessionId);
    const [moving] = records.splice(from, 1);
    if (request.placement === 'before' || request.placement === 'after') to = records.findIndex((row) => row.chatSessionId === request.targetChatSessionId) + (request.placement === 'after' ? 1 : 0);
    records.splice(to, 0, moving!);
    saved.revision++; saved.manualOrder = true;
    return { ...saved };
  });
  const getChatSession = vi.fn(async (_agent: string, id: string) => records.find((row) => row.chatSessionId === id)!);
  const updateCount = (key: string) => {
    const saved = settings.get(key) ?? group(key, 0);
    saved.totalCount = saved.matchingCount = records.filter((row) => chatGroupKey(row) === key).length;
    saved.revision++;
    settings.set(key, saved);
  };
  const createChatSession = vi.fn(overrides.createChatSession ?? (async () => {
    const added = chat('new', 'New chat', null);
    records.unshift(added);
    updateCount('unassigned');
    return added;
  }));
  const assignChatProject = vi.fn(overrides.assignChatProject ?? (async (_agent: string, id: string, projectId: string | null) => {
    const record = records.find((row) => row.chatSessionId === id)!;
    const previousKey = chatGroupKey(record);
    record.projectId = projectId;
    updateCount(previousKey);
    updateCount(chatGroupKey(record));
    return { ...record };
  }));
  installApi(createMockApi({ listProjects: async () => [project(p10, 'Projekt 10', true), project(p2, 'Projekt 2')],
    listChatSessions, listChatNavigation, updateChatNavigation, moveChatNavigation, getChatSession, ...overrides, createChatSession, assignChatProject }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  function Harness({ account = 'account', agent = 'agent' }: { account?: string; agent?: string }) {
    const state = useChatSessions(agent, account, true);
    return <>{linkedChat && <button onClick={() => state.select(linkedChat, undefined, true)}>Open linked chat</button>}
      <ChatSessions state={state} agentId={agent} mobile={mobile} onDeleted={() => {}} /></>;
  }
  const frame = (account = 'account', agent = 'agent') => <MantineProvider theme={theme} env="test"><QueryClientProvider client={client}><ConfirmationProvider><Harness account={account} agent={agent} /></ConfirmationProvider></QueryClientProvider></MantineProvider>;
  const view = render(frame());
  return { client, view, settings, records, listChatSessions, listChatNavigation, updateChatNavigation, moveChatNavigation, getChatSession, createChatSession, assignChatProject,
    switchScope: (account: string, agent: string) => view.rerender(frame(account, agent)) };
}
const heading = (name: string) => within(screen.getByRole('region', { name })).getByRole('button', { name: new RegExp(`^${name} \\d+$`) });

beforeEach(() => { localStorage.clear(); backendConnection.select('chat-navigation-tests'); setLocalization({ ...getLocalization(), language: 'en' }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); Reflect.deleteProperty(document, 'elementFromPoint'); notice.mockClear(); installApi(tauriApi); setLocalization({ ...getLocalization(), language: 'en' }); });

function startDrag(handle: HTMLElement) {
  let hit: Element | null = handle;
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => hit });
  Object.assign(handle, { setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture: vi.fn() });
  fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
  const pointAt = (target: Element | null) => { hit = target; };
  return {
    over(target: Element | null, y = 30) { pointAt(target); fireEvent.pointerMove(handle, { pointerId: 1, clientX: 60, clientY: y }); },
    drop(target: Element | null, y = 30) { pointAt(target); fireEvent.pointerUp(handle, { pointerId: 1, clientX: 60, clientY: y }); },
  };
}

describe('project chat navigation', () => {
  it('naturally sorts groups, keeps unassigned last and only expands the selected group initially', async () => {
    setup();
    await screen.findByRole('region', { name: 'Projekt 2' });
    expect(screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'))).toEqual(['Projekt 2', 'Projekt 10', 'Without project']);
    expect(heading('Projekt 2')).toHaveAttribute('aria-expanded', 'true');
    expect(heading('Projekt 10')).toHaveAttribute('aria-expanded', 'false');
    expect(heading('Without project')).toHaveAttribute('aria-expanded', 'false');
    expect(await screen.findByRole('button', { name: /^Alpha / })).toBeInTheDocument();
    expect(screen.getByText('Archived')).toBeInTheDocument();
  });

  it('persists collapse and restores it after remounting', async () => {
    const result = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Projekt 2 2' }));
    await waitFor(() => expect(result.updateChatNavigation).toHaveBeenCalledWith('agent', p2, expect.objectContaining({ revision: 0, collapsed: true })));
    await waitFor(() => expect(heading('Projekt 2')).toHaveAttribute('aria-expanded', 'false'));
    await waitFor(() => expect(result.settings.get(p2)?.collapsed).toBe(true));
    result.view.unmount();
    setup({ collapsed: { [p2]: true } });
    expect(await screen.findByRole('button', { name: 'Projekt 2 2' })).toHaveAttribute('aria-expanded', 'false');
  });

  it.each([false, true])('supports localized move actions and replaces the activity-sort action (mobile=%s)', async (mobile) => {
    const result = setup({ mobile });
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    if (mobile) fireEvent.click(await screen.findByRole('button', { name: 'Chat auswählen' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Aktionen für Beta' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Nach oben' }));
    await waitFor(() => expect(result.moveChatNavigation).toHaveBeenCalledWith('agent', p2, { revision: 0, chatSessionId: 'b', placement: 'up' }));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Projekt 2' }).querySelector('.chat-session-select')).toHaveTextContent('Beta'));
    fireEvent.click(screen.getByRole('button', { name: 'Aktionen für Projekt 2' }));
    expect(await screen.findByRole('menuitem', { name: 'Neuer Chat' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Nach letzter Aktivität sortieren' })).not.toBeInTheDocument();
    expect(result.updateChatNavigation).not.toHaveBeenCalled();
    if (mobile) expect(screen.queryByRole('button', { name: 'Beta verschieben' })).not.toBeInTheDocument();
  });

  it.each([false, true])('creates and selects a project chat, revealing a closed archived group (mobile=%s)', async (mobile) => {
    const result = setup({ mobile, collapsed: { [p10]: true } });
    result.client.setQueryData(['project-chats', p10], []);
    if (mobile) fireEvent.click(await screen.findByRole('button', { name: 'Select chat' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Projekt 10' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'New chat' }));
    await waitFor(() => expect(result.assignChatProject).toHaveBeenCalledWith('agent', 'new', p10));
    expect(result.createChatSession).toHaveBeenCalledWith('agent');
    expect(result.createChatSession.mock.invocationCallOrder[0]).toBeLessThan(result.assignChatProject.mock.invocationCallOrder[0]!);
    await waitFor(() => expect(localStorage.getItem('chat-selection:account:agent')).toBe('new'));
    expect(result.client.getQueryState(['project-chats', p10])?.isInvalidated).toBe(true);
    if (mobile) {
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'Select chat' })).toHaveTextContent('New chat');
      fireEvent.click(screen.getByRole('button', { name: 'Select chat' }));
    }
    expect(await screen.findByRole('button', { name: /^New chat / })).toHaveAttribute('aria-current', 'true');
    expect(heading('Projekt 10')).toHaveTextContent('2');
    expect(heading('Projekt 10')).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(result.settings.get(p10)?.collapsed).toBe(false));
    expect(result.records.find((row) => row.chatSessionId === 'new')?.projectId).toBe(p10);
  });

  it.each([false, true])('creates an unassigned chat from the group or global button (group menu=%s)', async (groupMenu) => {
    const result = setup();
    await screen.findByRole('button', { name: /^Alpha / });
    if (groupMenu) {
      fireEvent.click(screen.getByRole('button', { name: 'Actions for Without project' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'New chat' }));
    } else fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(await screen.findByRole('button', { name: /^New chat / })).toHaveAttribute('aria-current', 'true');
    expect(result.assignChatProject).not.toHaveBeenCalled();
    expect(heading('Without project')).toHaveTextContent('2');
    expect(result.records.find((row) => row.chatSessionId === 'new')?.projectId).toBeNull();
  });

  it('allows creation during a title search and clears the search to reveal the new chat', async () => {
    const result = setup();
    const input = await screen.findByRole('textbox', { name: 'Search projects and chats' });
    fireEvent.change(input, { target: { value: 'Alpha' } });
    await waitFor(() => expect(result.listChatNavigation).toHaveBeenLastCalledWith('agent', 'Alpha'));
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Projekt 2' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'New chat' }));
    expect(await screen.findByRole('button', { name: /^New chat / })).toHaveAttribute('aria-current', 'true');
    expect(input).toHaveValue('');
    expect(result.assignChatProject).toHaveBeenCalledWith('agent', 'new', p2);
  });

  it('keeps the current selection and prevents duplicate creation until assignment finishes', async () => {
    const result = setup();
    let complete!: () => void;
    const pending = new Promise<void>((resolve) => { complete = resolve; });
    const assign = result.assignChatProject.getMockImplementation()!;
    result.assignChatProject.mockImplementationOnce(async (...args) => { await pending; return assign(...args); });
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Projekt 10' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'New chat' }));
    await waitFor(() => expect(result.assignChatProject).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: /^Alpha / })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'New chat' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Projekt 2' }));
    const item = await screen.findByRole('menuitem', { name: 'New chat' });
    expect(item).toHaveAttribute('data-disabled', 'true');
    fireEvent.click(item);
    expect(result.createChatSession).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(item, { key: 'Escape' });
    await act(async () => { complete(); await pending; });
    expect(await screen.findByRole('button', { name: /^New chat / })).toHaveAttribute('aria-current', 'true');
  });

  it.each(['creation', 'assignment'])('reports failed %s without changing the selection or deleting chats', async (failure) => {
    const fail = async () => { throw { code: 'http_error', status: 400, message: 'Something went wrong. Please try again.' }; };
    const deleteChatSession = vi.fn();
    const result = setup({ overrides: { deleteChatSession, ...(failure === 'creation' ? { createChatSession: fail } : { assignChatProject: fail }) } });
    await screen.findByRole('button', { name: /^Alpha / });
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Projekt 2' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'New chat' }));
    await waitFor(() => expect(notice).toHaveBeenCalledWith(expect.objectContaining({ message: 'Something went wrong. Please try again.' })));
    await waitFor(() => expect(screen.getByRole('button', { name: 'New chat' })).toBeEnabled());
    expect(screen.getByRole('button', { name: /^Alpha / })).toHaveAttribute('aria-current', 'true');
    expect(deleteChatSession).not.toHaveBeenCalled();
    if (failure === 'assignment') {
      fireEvent.click(heading('Without project'));
      const created = await screen.findByRole('button', { name: /^New chat / });
      expect(created).not.toHaveAttribute('aria-current');
      expect(result.records.find((row) => row.chatSessionId === 'new')?.projectId).toBeNull();
      expect(heading('Without project')).toHaveTextContent('2');
    } else {
      expect(result.assignChatProject).not.toHaveBeenCalled();
      expect(result.records.some((row) => row.chatSessionId === 'new')).toBe(false);
    }
  });

  it('blocks both creation controls while offline without replaying on reconnect', async () => {
    const result = setup();
    await screen.findByRole('button', { name: /^Alpha / });
    act(() => backendConnection.probe({ state: 'unreachable' }, backendConnection.begin()));
    expect(screen.getByRole('button', { name: 'New chat' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Projekt 2' }));
    const item = await screen.findByRole('menuitem', { name: 'New chat' });
    expect(item).toHaveAttribute('data-disabled', 'true');
    fireEvent.click(item);
    act(() => backendConnection.probe({ state: 'reachable' }, backendConnection.begin()));
    expect(result.createChatSession).not.toHaveBeenCalled();
    expect(result.assignChatProject).not.toHaveBeenCalled();
  });

  it('reveals a linked chat in a saved closed group and lets it be collapsed again', async () => {
    const result = setup({ linkedChat: 'c', collapsed: { [p10]: true } });
    await screen.findByRole('button', { name: 'Projekt 10 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Open linked chat' }));
    await screen.findByRole('button', { name: /^Gamma / });
    await waitFor(() => expect(result.updateChatNavigation).toHaveBeenCalledWith('agent', p10, expect.objectContaining({ collapsed: false })));
    await waitFor(() => expect(heading('Projekt 10')).toBeEnabled());
    fireEvent.click(heading('Projekt 10'));
    await waitFor(() => expect(heading('Projekt 10')).toHaveAttribute('aria-expanded', 'false'));
  });

  it('retains a successfully saved collapse if subsequent refresh fails', async () => {
    let reads = 0;
    setup({ overrides: { listChatNavigation: async () => {
      if (++reads > 1) throw { code: 'http_error', status: 503 };
      return [group(p2, 2)];
    } } });
    fireEvent.click(await screen.findByRole('button', { name: 'Projekt 2 2' }));
    await screen.findByRole('button', { name: 'Try again' });
    expect(heading('Projekt 2')).toHaveAttribute('aria-expanded', 'false');
  });

  it('searches titles beyond loaded pages and restores collapsed state after clearing search', async () => {
    const records = Array.from({ length: 35 }, (_, index) => chat(`chat-${index}`, index === 34 ? 'Old special topic' : `Chat ${index}`));
    const result = setup({ records, pageSize: 2, collapsed: { [p2]: true } });
    const input = await screen.findByRole('textbox', { name: 'Search projects and chats' });
    fireEvent.change(input, { target: { value: 'SPECIAL' } });
    await screen.findByRole('button', { name: /^Old special topic / });
    expect(result.listChatSessions).toHaveBeenCalledWith('agent', undefined, { groupKey: p2, revision: 0, search: 'SPECIAL' });
    expect(heading('Projekt 2')).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Old special topic' }));
    expect(await screen.findByRole('menuitem', { name: 'Move up' })).toHaveAttribute('data-disabled', 'true');
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Move up' }), { key: 'Escape' });
    fireEvent.change(input, { target: { value: '' } });
    await waitFor(() => expect(heading('Projekt 2')).toHaveAttribute('aria-expanded', 'false'));
    expect(result.updateChatNavigation).not.toHaveBeenCalled();
  });

  it('project-name matches show all chats and no matches have an empty state', async () => {
    const result = setup({ collapsed: { [p10]: true } });
    const input = await screen.findByRole('textbox', { name: 'Search projects and chats' });
    fireEvent.change(input, { target: { value: 'projekt 10' } });
    await screen.findByRole('button', { name: /^Gamma / });
    expect(result.listChatSessions).toHaveBeenCalledWith('agent', undefined, { groupKey: p10, revision: 0, search: '' });
    expect(screen.queryByRole('region', { name: 'Projekt 2' })).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'no-such-chat' } });
    expect(await screen.findByText('No matching projects or chats.')).toBeInTheDocument();
  });

  it('loads a group in pages and permits moving down across a page boundary', async () => {
    const result = setup({ pageSize: 1 });
    await screen.findByRole('button', { name: 'Actions for Alpha' });
    expect(screen.queryByRole('button', { name: 'Actions for Beta' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Alpha' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move down' }));
    await waitFor(() => expect(result.moveChatNavigation).toHaveBeenCalledWith('agent', p2, expect.objectContaining({ placement: 'down' })));
    await screen.findByRole('button', { name: 'Actions for Beta' });
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await screen.findByRole('button', { name: 'Actions for Alpha' });
    expect(result.listChatSessions).toHaveBeenCalledWith('agent', '1', expect.objectContaining({ groupKey: p2, revision: 1 }));
  });

  it('opens an old selected chat directly instead of scanning the flat list', async () => {
    const records = Array.from({ length: 35 }, (_, i) => chat(`chat-${i}`, `Chat ${i}`));
    localStorage.setItem('chat-selection:account:agent', 'chat-34');
    const result = setup({ records });
    await waitFor(() => expect(result.getChatSession).toHaveBeenCalledWith('agent', 'chat-34'));
    expect(await screen.findByRole('button', { name: 'Projekt 2 35' })).toHaveAttribute('aria-expanded', 'true');
    expect(result.listChatSessions.mock.calls.filter((call) => !call[2])).toHaveLength(1);
  });

  it('rolls back failed moves, shows conflicts and keeps chat selection', async () => {
    setup({ overrides: { moveChatNavigation: async () => { throw { code: 'http_error', status: 409 }; } } });
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Beta' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move up' }));
    await waitFor(() => expect(notice).toHaveBeenCalledWith(expect.objectContaining({ message: 'The chat group changed on another device. Please try again.' })));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Projekt 2' }).querySelector('.chat-session-select')).toHaveTextContent('Alpha'));
    expect(screen.getByRole('button', { name: /^Alpha / })).toHaveAttribute('aria-current', 'true');
  });

  it('allows local collapsing while offline without submitting changes or replaying on reconnect', async () => {
    const result = setup();
    await screen.findByRole('button', { name: 'Projekt 2 2' });
    act(() => backendConnection.probe({ state: 'unreachable' }, backendConnection.begin()));
    fireEvent.click(heading('Projekt 2'));
    expect(heading('Projekt 2')).toHaveAttribute('aria-expanded', 'false');
    act(() => backendConnection.probe({ state: 'reachable' }, backendConnection.begin()));
    expect(result.updateChatNavigation).not.toHaveBeenCalled();
  });

  it.each(['before', 'after'] as const)('moves with the pointer %s a chat in the same group', async (placement) => {
    const result = setup();
    const drag = startDrag(await screen.findByRole('button', { name: 'Move Beta' }));
    const target = screen.getByRole('button', { name: /^Alpha / }).closest('.chat-session-row')!;
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ y: 40, height: 20 }));
    const y = placement === 'before' ? 45 : 55;
    drag.over(target, y);
    expect(target).toHaveAttribute('data-drop', placement);
    drag.drop(target, y);
    await waitFor(() => expect(result.moveChatNavigation).toHaveBeenCalledExactlyOnceWith('agent', p2, expect.objectContaining({ chatSessionId: 'b', targetChatSessionId: 'a', placement })));
    expect(result.assignChatProject).not.toHaveBeenCalled();
  });

  it('assigns the open chat to a collapsed group using its heading', async () => {
    const result = setup({ collapsed: { [p10]: true } });
    const drag = startDrag(await screen.findByRole('button', { name: 'Move Alpha' }));
    const target = heading('Projekt 10');
    expect(target).toHaveAttribute('aria-expanded', 'false');
    drag.over(target);
    expect(target.closest('.chat-session-group-heading')).toHaveAttribute('data-project-drop-active', 'true');
    drag.drop(target);
    await waitFor(() => expect(result.assignChatProject).toHaveBeenCalledExactlyOnceWith('agent', 'a', p10));
    expect(await screen.findByRole('button', { name: 'Projekt 10 2' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(heading('Projekt 10'));
    expect(await screen.findByRole('button', { name: /^Alpha / })).toHaveAttribute('aria-current', 'true');
    expect(result.moveChatNavigation).not.toHaveBeenCalled();
  });

  it.each([['Projekt 10', p10], ['Without project', null]] as const)('offers empty %s as a drop target only while dragging', async (name, projectId) => {
    const result = setup({ records: [chat('a', 'Alpha')] });
    const handle = await screen.findByRole('button', { name: 'Move Alpha' });
    expect(screen.queryByRole('region', { name })).not.toBeInTheDocument();
    const drag = startDrag(handle);
    drag.over(handle);
    expect(heading(name)).toHaveTextContent('0');
    drag.drop(heading(name));
    expect(screen.queryByRole('button', { name: `${name} 0` })).not.toBeInTheDocument();
    await waitFor(() => expect(result.assignChatProject).toHaveBeenCalledExactlyOnceWith('agent', 'a', projectId));
    expect(await screen.findByRole('button', { name: `${name} 1` })).toBeInTheDocument();
  });

  it.each(['escape', 'pointer cancel', 'outside', 'foreign row', 'busy', 'search', 'offline'] as const)('does not move a conversation on %s', async (reason) => {
    const result = setup({ records: [{ ...chat('a', 'Alpha'), isWorking: reason === 'busy' }, chat('c', 'Gamma', p10)], collapsed: { [p10]: false } });
    const handle = await screen.findByRole('button', { name: 'Move Alpha' });
    const drag = startDrag(handle);
    const target = heading('Projekt 10');
    drag.over(target);
    if (reason === 'escape') fireEvent.keyDown(window, { key: 'Escape' });
    if (reason === 'pointer cancel') fireEvent.pointerCancel(handle, { pointerId: 1 });
    if (reason === 'search') fireEvent.change(screen.getByRole('textbox', { name: 'Search projects and chats' }), { target: { value: 'Alpha' } });
    if (reason === 'offline') act(() => backendConnection.probe({ state: 'unreachable' }, backendConnection.begin()));
    drag.drop(reason === 'outside' ? null : reason === 'foreign row' ? await screen.findByRole('button', { name: /^Gamma / }) : target);
    expect(target.closest('.chat-session-group-heading')).not.toHaveAttribute('data-project-drop-active');
    expect(result.assignChatProject).not.toHaveBeenCalled();
    expect(result.moveChatNavigation).not.toHaveBeenCalled();
  });

  it('scrolls the chat navigation near the bottom during a drag', async () => {
    setup();
    const handle = await screen.findByRole('button', { name: 'Move Alpha' });
    const sidebar = screen.getByRole('complementary', { name: 'Chat sessions' });
    vi.spyOn(sidebar, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ width: 260, height: 300 }));
    let frame: FrameRequestCallback | undefined;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frame = callback; return 1; });
    const drag = startDrag(handle);
    drag.over(handle, 280);
    act(() => frame?.(0));
    expect(sidebar.scrollTop).toBeGreaterThan(0);
    fireEvent.keyDown(window, { key: 'Escape' });
  });

  it('keeps the selected chat in its source group when assignment fails', async () => {
    const result = setup({ overrides: { assignChatProject: async () => { throw { code: 'http_error', status: 409 }; } } });
    const drag = startDrag(await screen.findByRole('button', { name: 'Move Alpha' }));
    drag.drop(heading('Projekt 10'));
    await waitFor(() => expect(notice).toHaveBeenCalledWith(expect.objectContaining({ color: 'red' })));
    expect(result.assignChatProject).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /^Alpha / })).toHaveAttribute('aria-current', 'true');
    expect(heading('Projekt 2')).toHaveTextContent('2');
  });

  it('legacy servers retain the flat chat list and navigation failures offer retry', async () => {
    const result = setup({ overrides: { listChatNavigation: async () => { throw { code: 'http_error', status: 404 }; } } });
    await screen.findByRole('button', { name: /^Alpha / });
    expect(screen.queryByRole('textbox', { name: 'Search projects and chats' })).not.toBeInTheDocument();
    result.view.unmount();
    setup({ overrides: { listChatNavigation: async () => { throw { code: 'http_error', status: 503 }; } } });
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('navigation grouping', () => {
  it('omits empty groups and preserves unknown and archived projects with deterministic ties', () => {
    const missing = 'b'.repeat(32);
    const result = chatNavigationGroups([group(p10, 2), group(p2, 2), group(missing, 1), group('unassigned', 1), group('c'.repeat(32), 0)],
      [project(p10, 'Project 2', true), project(p2, 'project 2')], 'en', '');
    expect(result.map((row) => row.groupKey)).toEqual([p2, p10, missing, 'unassigned']);
    expect(result.find((row) => row.groupKey === missing)?.name).toBe('Project unavailable');
    expect(result.find((row) => row.groupKey === p10)?.archived).toBe(true);
  });
});
