import { formatDateTime as localizeFormatDateTime } from '../localization/format';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { backendWritesBlocked } from '../lib/backendConnection';
import { BackendAction } from './BackendAction';
import { ChatProjectDialog } from './ChatProject';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Badge, Button, Collapse, Drawer, Group, Menu, Modal, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconChevronDown, IconChevronRight, IconDots, IconEdit, IconGripVertical, IconPlus, IconSearch, IconTrash } from '@tabler/icons-react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { notifications } from '../lib/notifications';
import { api } from '../lib/ipc';
import { errorOf, type ChatSessionRecord, type ChatSessionPage, type ChatNavigationGroup, type ChatNavigationMove } from '../types';
import { useConfirmation } from './ConfirmationProvider';
import { ErrorState, LoadingState } from './States';
import { IconAction } from './IconAction';
import { useDebouncedValue } from '@mantine/hooks';
import { useBackendConnection } from '../lib/useBackendConnection';
import { chatNavigationGroups, chatGroupKey, navigationUnavailable, updateNavigationCache } from '../lib/chatNavigation';
import { useChatNavigationDrag, type ChatDragSource } from '../lib/useChatNavigationDrag';

const groupChatQueryKey = (scopeKey: string[], group: Pick<ChatNavigationGroup, 'groupKey' | 'revision'>, search: string) =>
  [...scopeKey, 'group', group.groupKey, group.revision, search];

export function useChatSessions(agentId: string, accountKey: string, active: boolean) {
  const client = useQueryClient();
  const queryKey = useMemo(() => ['chat-sessions', accountKey, agentId], [accountKey, agentId]);
  const query = useInfiniteQuery({
    queryKey, queryFn: ({ pageParam }) => api.listChatSessions(agentId, pageParam),
    initialPageParam: undefined as string | undefined, getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: Boolean(agentId) && active, refetchInterval: 4_000,
  });
  const flatChats = useMemo(() => [...new Map((query.data?.pages.flatMap((page) => page.items ?? []) ?? []).map((chat) => [chat.chatSessionId, chat])).values()], [query.data]);
  const [selection, setSelection] = useState<Record<string, string>>({});
  const storageKey = `chat-selection:${accountKey}:${agentId}`;
  const remembered = (() => { try { return localStorage.getItem(storageKey) ?? ''; } catch { return ''; } })();
  const preferred = selection[storageKey] ?? remembered;
  const [reveal, setReveal] = useState<{ scope: string; id: string; serial: number } | null>(null);
  const foundInList = flatChats.some((chat) => chat.chatSessionId === preferred);
  const selectionQuery = useQuery({ queryKey: [...queryKey, 'selection', preferred], queryFn: () => api.getChatSession(agentId, preferred),
    enabled: active && Boolean(agentId && preferred) && !foundInList, refetchInterval: active ? 4_000 : false, retry: false });
  const unavailableSelection = Boolean(selectionQuery.error && navigationUnavailable(selectionQuery.error));
  const resolvedChat = !unavailableSelection ? selectionQuery.data : undefined;
  const chats = useMemo(() => resolvedChat && !flatChats.some((chat) => chat.chatSessionId === resolvedChat.chatSessionId)
    ? [...flatChats, resolvedChat] : flatChats, [flatChats, resolvedChat]);
  const foundPreferred = chats.some((chat) => chat.chatSessionId === preferred);
  const checkingSelection = Boolean(preferred && !foundInList && !selectionQuery.error && selectionQuery.isPending);
  const selectedId = foundPreferred ? preferred : checkingSelection || (preferred && query.hasNextPage) ? '' : chats[0]?.chatSessionId ?? '';
  useEffect(() => {
    if (selectedId) {
      try { localStorage.setItem(storageKey, selectedId); } catch { /* Storage may be unavailable. */ }
    }
  }, [selectedId, storageKey]);
  const select = (id: string, chat?: ChatSessionRecord, revealGroup = false) => {
    if (chat) client.setQueryData([...queryKey, 'selection', id], chat);
    if (revealGroup) setReveal((current) => ({ scope: storageKey, id, serial: (current?.serial ?? 0) + 1 }));
    setSelection((current) => ({ ...current, [storageKey]: id }));
    try { if (id) localStorage.setItem(storageKey, id); else localStorage.removeItem(storageKey); } catch { /* Storage may be unavailable. */ }
  };
  // A remembered session can reside beyond the first page; load until found before falling back.
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    if (preferred && unavailableSelection && !chats.some((chat) => chat.chatSessionId === preferred) && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [preferred, chats, hasNextPage, isFetchingNextPage, fetchNextPage, unavailableSelection]);
  return { query, queryKey, chats, selectedId, select, reveal: reveal?.scope === storageKey ? reveal : null };
}

export function ChatSessions({ state, agentId, mobile, onDeleted, active = true, compressingChatId, workingChatId }: {
  state: ReturnType<typeof useChatSessions>; agentId: string; mobile: boolean; onDeleted: (id: string) => void; active?: boolean; compressingChatId?: string; workingChatId?: string;
}) {
  const localization = useLocalization();
  const { writesBlocked } = useBackendConnection();
  const client = useQueryClient();
  const confirm = useConfirmation();
  const [opened, setOpened] = useState(false);
  const [editing, setEditing] = useState<ChatSessionRecord | null>(null);
  const [projectChat, setProjectChat] = useState<ChatSessionRecord | null>(null);
  const [title, setTitle] = useState('');
  const selected = state.chats.find((chat) => chat.chatSessionId === state.selectedId);
  const reportError = (error: unknown) => notifications.show({ color: 'red', get title() { return t("Chat could not be updated"); }, message: errorOf(error).message });
  const refresh = () => client.invalidateQueries({ queryKey: state.queryKey });
  const refreshCreatedChat = () => Promise.all([refresh(), client.invalidateQueries({ queryKey: ['project-chats'] })]);
  const create = useMutation({ mutationFn: async (projectId: string | null) => {
    const chat = await api.createChatSession(agentId);
    return projectId ? api.assignChatProject(agentId, chat.chatSessionId, projectId) : chat;
  }, onSuccess: async (chat) => {
    await refreshCreatedChat(); setSearch(''); state.select(chat.chatSessionId, chat, true); setOpened(false);
  }, onError: async (error) => { reportError(error); await refreshCreatedChat(); } });
  const createChat = (projectId: string | null = null) => {
    if (!active || backendWritesBlocked() || create.isPending) return;
    create.mutate(projectId);
  };
  const rename = useMutation({ mutationFn: ({ id, name }: { id: string; name: string }) => api.renameChatSession(agentId, id, name), onSuccess: async () => { setEditing(null); await refresh(); }, onError: reportError });
  const remove = useMutation({ mutationFn: (id: string) => api.deleteChatSession(agentId, id), onSuccess: async (_result, id) => {
    onDeleted(id); if (state.selectedId === id) state.select(''); await refresh();
  }, onError: reportError });
  const deleteChat = async (chat: ChatSessionRecord) => {
    if (await confirm({ title: t("Delete “{arg0}”?", { arg0: chat.title }), get message() { return t("Permanently delete this chat, its messages and conversation context? This cannot be undone. Shared agent memory, saved work results and technical audit and usage records remain. Unreferenced attachments are removed by retention cleanup."); }, get confirmLabel() { return t("Delete chat"); } })) remove.mutate(chat.chatSessionId);
  };
  const [search, setSearch] = useState('');
  const [debouncedSearch] = useDebouncedValue(search.trim(), 200);
  const navigation = useQuery({ queryKey: [...state.queryKey, 'navigation', debouncedSearch],
    queryFn: () => api.listChatNavigation(agentId, debouncedSearch), enabled: active && Boolean(agentId),
    refetchInterval: active ? 4_000 : false, retry: false });
  const legacy = navigationUnavailable(navigation.error);
  const projectChatQuery = useQuery({ queryKey: [...state.queryKey, 'selection', projectChat?.chatSessionId ?? ''],
    queryFn: () => api.getChatSession(agentId, projectChat!.chatSessionId), enabled: active && Boolean(projectChat && navigation.data),
    refetchInterval: active && projectChat ? 4_000 : false, retry: false });
  const currentProjectChat = projectChatQuery.data ?? state.chats.find((chat) => chat.chatSessionId === projectChat?.chatSessionId) ?? projectChat;
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.listProjects, enabled: active && Boolean(navigation.data) });
  const scope = JSON.stringify(state.queryKey);
  const searching = Boolean(search.trim() || debouncedSearch);
  const [localExpansion, setLocalExpansion] = useState<Record<string, boolean>>({});
  const expansionKey = (key: string) => `${scope}:${key}`;
  const { mutate: saveGroupChange, isPending: savingGroup } = useMutation({ mutationFn: ({ group, collapsed }: { group: ChatNavigationGroup; collapsed: boolean; localKey: string; scopeKey: string[] }) =>
    api.updateChatNavigation(agentId, group.groupKey, { revision: group.revision, collapsed }),
    onSuccess: async (saved, variables) => {
      updateNavigationCache(client, variables.scopeKey, saved);
      await client.invalidateQueries({ queryKey: variables.scopeKey });
    },
    onError: (error) => { reportNavigationError(error); },
    onSettled: (_data, _error, variables) => {
      setLocalExpansion((current) => { const next = { ...current }; delete next[variables.localKey]; return next; });
    },
  });
  const reportNavigationError = (error: unknown, scopeKey = state.queryKey) => {
    notifications.show({ color: 'red', title: t('Chat could not be updated'), message: errorOf(error).status === 409
      ? t('The chat group changed on another device. Please try again.') : errorOf(error).message });
    void client.invalidateQueries({ queryKey: scopeKey });
  };
  const toggleGroup = (group: ChatNavigationGroup, expanded: boolean) => {
    const localKey = expansionKey(group.groupKey);
    setLocalExpansion((current) => ({ ...current, [localKey]: expanded }));
    if (!writesBlocked && active) saveGroupChange({ group, collapsed: !expanded, localKey, scopeKey: state.queryKey });
  };
  const selectedGroup = selected ? chatGroupKey(selected) : undefined;
  const revealed = useRef('');
  useEffect(() => {
    const token = state.reveal && `${scope}:${state.reveal.serial}`;
    const group = navigation.data?.find((item) => item.groupKey === selectedGroup);
    if (!token || revealed.current === token || state.reveal?.id !== state.selectedId || !group || savingGroup) return;
    revealed.current = token;
    if (group.collapsed !== true) return;
    const localKey = `${scope}:${group.groupKey}`;
    setLocalExpansion((current) => ({ ...current, [localKey]: true }));
    if (!writesBlocked && active) saveGroupChange({ group, collapsed: false, localKey, scopeKey: state.queryKey });
  }, [scope, state.reveal, state.selectedId, selectedGroup, navigation.data, savingGroup, saveGroupChange, writesBlocked, active, state.queryKey]);

  const reorder = useMutation({
    mutationFn: ({ agent, groupKey, request }: { agent: string; scopeKey: string[]; groupKey: string; request: ChatNavigationMove }) =>
      api.moveChatNavigation(agent, groupKey, request),
    onMutate: async ({ scopeKey, groupKey, request }) => {
      const queryKey = groupChatQueryKey(scopeKey, { groupKey, revision: request.revision }, '');
      await client.cancelQueries({ queryKey });
      const previous = client.getQueryData<InfiniteData<ChatSessionPage, string | undefined>>(queryKey);
      if (!previous) return { previous, queryKey };
      const rows = previous.pages.flatMap((page) => page.items);
      const from = rows.findIndex((chat) => chat.chatSessionId === request.chatSessionId);
      let to = request.placement === 'up' ? from - 1 : request.placement === 'down' ? from + 1
        : rows.findIndex((chat) => chat.chatSessionId === request.targetChatSessionId);
      if (from >= 0 && to >= 0 && to < rows.length && to !== from) {
        const [chat] = rows.splice(from, 1);
        if (request.placement === 'before' || request.placement === 'after') {
          to = rows.findIndex((row) => row.chatSessionId === request.targetChatSessionId) + (request.placement === 'after' ? 1 : 0);
        }
        rows.splice(to, 0, chat!);
        let offset = 0;
        client.setQueryData(queryKey, { ...previous, pages: previous.pages.map((page) => {
          const items = rows.slice(offset, offset + page.items.length); offset += page.items.length;
          return { ...page, items };
        }) });
      }
      return { previous, queryKey };
    },
    onSuccess: async (saved, { scopeKey }) => {
      updateNavigationCache(client, scopeKey, saved);
      await client.invalidateQueries({ queryKey: scopeKey });
    },
    onError: (error, { scopeKey }, context) => {
      if (context?.previous) client.setQueryData(context.queryKey, context.previous);
      reportNavigationError(error, scopeKey);
    },
  });
  const reassign = useMutation({
    mutationFn: ({ agent, chatId, projectId }: { agent: string; scopeKey: string[]; chatId: string; projectId: string | null }) =>
      api.assignChatProject(agent, chatId, projectId),
    onSuccess: async (chat, { scopeKey, chatId }) => {
      client.setQueryData([...scopeKey, 'selection', chatId], chat);
      await Promise.all([
        client.invalidateQueries({ queryKey: scopeKey }),
        client.invalidateQueries({ queryKey: ['project-chats'] }),
      ]);
    },
    onError: (error, { scopeKey }) => {
      reportError(error);
      void client.invalidateQueries({ queryKey: scopeKey });
    },
  });
  const canAssignProject = (chat: ChatSessionRecord) => !chat.isWorking && !chat.hasPendingQuestion
    && chat.chatSessionId !== compressingChatId && chat.chatSessionId !== workingChatId;
  const navigationBusy = savingGroup || reorder.isPending || reassign.isPending;
  const canMove = active && !writesBlocked && !searching && !navigationBusy;
  const moveChat = (source: ChatDragSource, placement: ChatNavigationMove['placement'], targetChatSessionId?: string) => {
    if (!canMove || backendWritesBlocked()) return;
    reorder.mutate({ agent: agentId, scopeKey: state.queryKey, groupKey: source.groupKey, request: {
      revision: source.revision, chatSessionId: source.chatId, placement, targetChatSessionId,
    } });
  };
  const { preview, setSidebar, start, onPointerMove, onPointerUp, onPointerCancel } = useChatNavigationDrag(canMove && !mobile, scope, (source, target) => {
    if (target.chatId !== undefined) {
      moveChat(source, target.placement, target.chatId);
      return;
    }
    if (!canMove || backendWritesBlocked()) return;
    if (target.groupKey !== 'unassigned' && !projects.data?.some((project) => project.projectId === target.groupKey)) return;
    reassign.mutate({ agent: agentId, scopeKey: state.queryKey, chatId: source.chatId, projectId: target.groupKey === 'unassigned' ? null : target.groupKey });
  });
  const groups = chatNavigationGroups(navigation.data ?? [], projects.data ?? [], localization.language, debouncedSearch, Boolean(preview));
  const renderRow = (chat: ChatSessionRecord, ordering?: RowOrdering) => {
    const dropTarget = preview?.target;
    const canAssign = canAssignProject(chat);
    return <Group key={chat.chatSessionId} gap={4} wrap="nowrap" className="chat-session-row"
      data-chat-drag-id={ordering && chat.chatSessionId} data-chat-group-key={ordering?.groupKey} data-project-movable={canAssign || undefined}
      data-dragging={preview?.sourceId === chat.chatSessionId || undefined} data-drop={dropTarget?.chatId === chat.chatSessionId ? dropTarget.placement : undefined}
      data-selected={chat.chatSessionId === state.selectedId || undefined}>
      {ordering && !mobile && <UnstyledButton className="chat-session-drag-handle" aria-label={t('Move {arg0}', { arg0: chat.title })}
        disabled={ordering.disabled} onPointerDown={(event) => start(event, { ...ordering, chatId: chat.chatSessionId })}
        onLostPointerCapture={onPointerCancel}>
        <IconGripVertical size={16} aria-hidden="true" />
      </UnstyledButton>}
      <UnstyledButton className="chat-session-select" aria-current={chat.chatSessionId === state.selectedId ? 'true' : undefined} onClick={() => { state.select(chat.chatSessionId, chat); setOpened(false); }}>
        <Text size="sm" fw={600} lineClamp={2}>{chat.title}</Text>
        <Text size="xs" c="dimmed">{localizeFormatDateTime(new Date(chat.lastActivityAt))}</Text>
        {chat.hasPendingQuestion ? <Badge size="xs" color="orange">{t("Question")}</Badge> : chat.isWorking && <Badge size="xs">{t("Working")}</Badge>}
      </UnstyledButton>
      <Menu position="bottom-end"><Menu.Target><IconAction variant="subtle" label={t("Actions for {arg0}", { arg0: chat.title })}><IconDots size={18} /></IconAction></Menu.Target><Menu.Dropdown>
        {ordering && <>
          <BackendAction><Menu.Item leftSection={<IconArrowUp size={16} />} disabled={ordering.disabled || ordering.first} onClick={() => moveChat({ ...ordering, chatId: chat.chatSessionId }, 'up')}>{t('Move up')}</Menu.Item></BackendAction>
          <BackendAction><Menu.Item leftSection={<IconArrowDown size={16} />} disabled={ordering.disabled || ordering.last} onClick={() => moveChat({ ...ordering, chatId: chat.chatSessionId }, 'down')}>{t('Move down')}</Menu.Item></BackendAction>
        </>}
        <Menu.Item leftSection={<IconEdit size={16} />} onClick={() => { setEditing(chat); setTitle(chat.title); }}>{t("Rename")}</Menu.Item>
        <BackendAction><Menu.Item disabled={!active || !canAssign || navigationBusy}
          onClick={() => { setProjectChat(chat); setOpened(false); }}>{t('Assign or change project')}</Menu.Item></BackendAction>
        <BackendAction><Menu.Item color="red" leftSection={<IconTrash size={16} />} disabled={chat.isWorking || chat.hasPendingQuestion || remove.isPending} onClick={() => void deleteChat(chat)}>{t("Delete")}</Menu.Item></BackendAction>
      </Menu.Dropdown></Menu>
    </Group>;
  };

  const list = <Stack gap="xs" className="chat-session-list">
    <BackendAction><IconAction label={t("New chat")} disabled={!active || create.isPending} loading={create.isPending} onClick={() => createChat()}><IconPlus size={18} /></IconAction></BackendAction>
    {legacy ? <>
      {state.query.isLoading && <LoadingState label={t("Loading chats…")} />}
      {state.query.error && <ErrorState error={state.query.error} retry={() => void state.query.refetch()} />}
      {!state.query.isLoading && !state.chats.length && <Text size="sm" c="dimmed">{t("Create a chat to get started.")}</Text>}
      {state.chats.map((chat) => renderRow(chat))}
      {state.query.hasNextPage && <Button variant="subtle" loading={state.query.isFetchingNextPage} onClick={() => void state.query.fetchNextPage()}>{t("Load more")}</Button>}
    </> : <>
      <TextInput aria-label={t('Search projects and chats')} placeholder={t('Search projects and chats')} leftSection={<IconSearch size={16} />}
        value={search} maxLength={120} onChange={(event) => setSearch(event.currentTarget.value)} />
      {navigation.isLoading && <LoadingState label={t('Loading chats…')} />}
      {navigation.error && <ErrorState error={navigation.error} retry={() => void refresh()} />}
      {projects.error && <ErrorState error={projects.error} retry={() => void projects.refetch()} />}
      {!navigation.isLoading && !navigation.error && !groups.length && <Text size="sm" c="dimmed">{debouncedSearch ? t('No matching projects or chats.') : t('Create a chat to get started.')}</Text>}
      {groups.map((group) => {
        const key = expansionKey(group.groupKey);
        const expanded = group.totalCount > 0 && (Boolean(debouncedSearch) || (localExpansion[key] ?? (group.collapsed === null ? selectedGroup === group.groupKey : !group.collapsed)));
        return <ChatSessionGroup key={group.groupKey} group={group} state={state} agentId={agentId} expanded={expanded}
          search={group.projectMatches ? '' : debouncedSearch} searching={searching} active={active && (!mobile || opened)}
          disabled={writesBlocked || !active || navigationBusy} renderRow={renderRow}
          acceptsProjectDrop={!mobile && (group.projectId === null || Boolean(projects.data?.some((project) => project.projectId === group.projectId)))}
          projectDropActive={preview?.target?.groupKey === group.groupKey && preview.target.chatId === undefined}
          onToggle={() => toggleGroup(group, !expanded)} onRefresh={refresh}
          creating={create.isPending} onCreate={() => createChat(group.projectId)} />;
      })}
    </>}
  </Stack>;
  return <>
    {currentProjectChat && <ChatProjectDialog key={currentProjectChat.chatSessionId} chat={{ ...currentProjectChat, isWorking: currentProjectChat.isWorking || currentProjectChat.chatSessionId === workingChatId }} agentId={agentId} active={active}
      accountKey={state.queryKey[1] ?? ''} compressing={currentProjectChat.chatSessionId === compressingChatId} onClose={() => setProjectChat(null)} />}
    {mobile ? <><Button variant="subtle" justify="space-between" aria-label={t("Select chat")} onClick={() => setOpened(true)}>{selected?.title ?? t("Chats")} ▾</Button><Drawer opened={opened} onClose={() => setOpened(false)} title={t("Chats")} closeButtonProps={{ 'aria-label': t("Close chat selection") }}>{list}</Drawer></> : <aside ref={setSidebar} className="chat-sessions-sidebar" aria-label={t("Chat sessions")}
      onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}>{list}</aside>}
    <Modal opened={editing !== null} onClose={() => setEditing(null)} title={t("Rename chat")}><form onSubmit={(event) => { event.preventDefault(); if (!backendWritesBlocked() && editing && title.trim()) rename.mutate({ id: editing.chatSessionId, name: title.trim() }); }}>
      <TextInput autoFocus label={t("Chat name")} maxLength={120} value={title} onChange={(event) => setTitle(event.currentTarget.value)} />
      <BackendAction><Button type="submit" mt="md" disabled={!title.trim()} loading={rename.isPending}>{t("Save")}</Button></BackendAction>
    </form></Modal>
  </>;
}

interface RowOrdering extends Pick<ChatDragSource, 'groupKey' | 'revision'> {
  disabled: boolean;
  first: boolean;
  last: boolean;
}

function ChatSessionGroup({ group, state, agentId, expanded, search, searching, active, disabled, creating, renderRow, acceptsProjectDrop, projectDropActive, onToggle, onCreate, onRefresh }: {
  group: ChatNavigationGroup & { name: string; archived: boolean; projectMatches: boolean };
  state: ReturnType<typeof useChatSessions>; agentId: string; expanded: boolean; search: string; searching: boolean; active: boolean; disabled: boolean; creating: boolean;
  acceptsProjectDrop: boolean; projectDropActive: boolean;
  renderRow(chat: ChatSessionRecord, ordering: RowOrdering): ReactNode;
  onToggle(): void; onCreate(): void; onRefresh(): Promise<unknown>;
}) {
  const contentId = useId();
  const queryKey = groupChatQueryKey(state.queryKey, group, search);
  const query = useInfiniteQuery({ queryKey,
    queryFn: ({ pageParam }) => api.listChatSessions(agentId, pageParam, { groupKey: group.groupKey, revision: group.revision, search }),
    initialPageParam: undefined as string | undefined, getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: active && expanded, refetchInterval: active && expanded ? 4_000 : false, retry: false });
  const chats = [...new Map((query.data?.pages.flatMap((page) => page.items) ?? []).map((chat) => [chat.chatSessionId, chat])).values()];
  const seenConflict = useRef<unknown>(null);
  useEffect(() => {
    if (query.error && errorOf(query.error).status === 409 && seenConflict.current !== query.error) {
      seenConflict.current = query.error;
      void onRefresh();
    }
  }, [query.error, onRefresh]);
  const blocked = disabled || searching || !active;
  return <section className="chat-session-group" aria-label={group.name}>
    <Group gap={4} wrap="nowrap" className="chat-session-group-heading" data-chat-drop-group={acceptsProjectDrop ? group.groupKey : undefined}
      data-project-drop-active={projectDropActive || undefined}>
      <UnstyledButton className="chat-session-group-toggle" aria-expanded={expanded} aria-controls={contentId} disabled={!group.totalCount || searching || !active || (disabled && !backendWritesBlocked())} onClick={onToggle}>
        <Group gap={6} wrap="nowrap">
          {expanded ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
          <Text size="sm" fw={600} className="chat-session-group-name">{group.name}</Text>
          <Badge size="xs" variant="light">{search ? group.matchingCount : group.totalCount}</Badge>
        </Group>
      </UnstyledButton>
      {group.archived && <Badge size="xs" color="gray">{t('Archived')}</Badge>}
      {group.totalCount > 0 && <Menu position="bottom-end"><Menu.Target><IconAction variant="subtle" label={t('Actions for {arg0}', { arg0: group.name })}><IconDots size={16} /></IconAction></Menu.Target>
        <Menu.Dropdown><BackendAction><Menu.Item leftSection={<IconPlus size={16} />} disabled={disabled || !active || creating} onClick={onCreate}>{t('New chat')}</Menu.Item></BackendAction></Menu.Dropdown>
      </Menu>}
    </Group>
    <Collapse expanded={expanded}><div id={contentId} className="chat-session-group-chats">{expanded && <>
      {query.isLoading && <LoadingState label={t('Loading chats…')} />}
      {query.error && <ErrorState error={query.error} retry={() => void onRefresh()} />}
      {chats.map((chat, index) => renderRow(chat, {
        groupKey: group.groupKey, revision: group.revision,
        disabled: blocked, first: index === 0, last: index === chats.length - 1 && !query.hasNextPage,
      }))}
      {query.hasNextPage && <Button variant="subtle" loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{t('Load more')}</Button>}
    </>}</div></Collapse>
  </section>;
}
