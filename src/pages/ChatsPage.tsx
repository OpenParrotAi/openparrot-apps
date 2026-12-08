import { useLocation, useNavigate } from 'react-router-dom';
import { ChatProject } from '../components/ChatProject';
import { ChatAgentStrip } from '../components/ChatAgentStrip';
import { ChatActivityIndicator } from '../components/ChatActivityIndicator';
import { ProjectNoteDialog } from '../components/ProjectNoteDialog';
import { formatDateTime, localizedNumberFormat as localizeLocalizedNumberFormat } from '../localization/format';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { backendWritesBlocked } from '../lib/backendConnection';
import { BackendAction } from '../components/BackendAction';
import { ChatSessions, useChatSessions } from '../components/ChatSessions';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Badge, Button, Drawer, Group, Loader, LoadingOverlay, Menu, Modal, Paper, ScrollArea, Stack, Text, Textarea, TextInput, UnstyledButton } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconAlertTriangle, IconArrowDown, IconArrowLeft, IconBrain, IconChevronRight, IconCircleCheck, IconCopy, IconHelpCircle, IconHierarchy3, IconPaperclip, IconPhoto, IconPlayerSkipForward, IconPlayerStop, IconPlus, IconSearch, IconSend, IconSparkles, IconTrash, IconUpload, IconX } from '@tabler/icons-react';
import { notifications } from '../lib/notifications';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { asList, errorOf, idOf, type Agent, type AgentQuestionPrompt, type ChatActivityStatus, type ChatMessage, type MessageAttachment, type PendingQuestionState, type QuestionSubmission, type Skill, type UsageLimitStatus } from '../types';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { Markdown } from '../components/Markdown';
import { AgentAvatar } from '../components/AgentAvatar';
import { MarkdownEditor, type MarkdownEditorMode } from '../components/MarkdownEditor';
import { UserAvatar } from '../components/UserAvatar';
import { usageState } from '../lib/usageFormatting';
import { AgentQuestionForm } from '../components/AgentQuestionForm';
import { agentQuestionMessagePresentation, isUserMessage, messageContent, messageKind, parseAnswerDisplay, questionAskerFromMessage, questionPromptFromPending, questionPromptText } from '../lib/agentQuestions';
import { normalizeAssistantChatMarkdown } from '../lib/chatMarkdown';
import { chronologicalMessages, reconcileOptimisticMessages, type OptimisticChatEntry } from '../lib/chatOptimism';
import { useAgentQuestions } from '../lib/useAgentQuestions';
import { useConfirmation } from '../components/ConfirmationProvider';
import { useMarkdownNavigation } from '../lib/useMarkdownNavigation';
import { useAuth } from '../auth/AuthContext';
import { PageHeader } from '../components/PageHeader';
import { PageRefreshButton } from '../components/PageRefreshButton';
import { copyTextToClipboard } from '../lib/clipboard';
import { chatMessagePage, mergeChatMessagePages, olderMessagesCursor } from '../lib/chatHistory';
import { ChatUsageIndicator } from '../components/ChatUsageIndicator';
import { IconAction } from '../components/IconAction';

interface LocalQuestionAnswer {
  questionId: string;
  runId: string;
  message: ChatMessage;
}

interface WorkingOverride {
  value: boolean;
  knownServerIds: string[];
  knownServerCount: number;
  startedAt?: string;
  runId?: string;
}

const activityCompletesOverride = (activity: ChatActivityStatus | undefined, override: WorkingOverride | undefined) =>
  activity?.state === 'idle' && Boolean(override?.value) && Boolean(activity.runId)
  && (activity.runId === override?.runId
    || Boolean(override?.startedAt && activity.runCreatedAt
      && Date.parse(activity.runCreatedAt) >= Date.parse(override.startedAt) - 1_000));

export interface ChatHistoryUsage {
  inputTokens: number;
  warningThreshold: number;
  percent: number;
  progress: number;
  warn: boolean;
}

const validMetricNumber = (value: unknown) => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export const chatHistoryUsageFromMessages = (messages: readonly ChatMessage[]): ChatHistoryUsage | null => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    const inputTokens = validMetricNumber(message.chatHistoryInputTokens ?? message.ChatHistoryInputTokens);
    const warningThreshold = validMetricNumber(message.chatHistoryInputTokenWarningThreshold ?? message.ChatHistoryInputTokenWarningThreshold);
    if (inputTokens === null || inputTokens < 0 || warningThreshold === null || warningThreshold <= 0) continue;
    const estimated = String(message.chatHistoryInputTokensProvenance ?? message.ChatHistoryInputTokensProvenance ?? '').toLowerCase() === 'estimatedaftercompression'
      || Number(message.chatHistoryInputTokensProvenance ?? message.ChatHistoryInputTokensProvenance) === 1;
    if (estimated) return null;
    const percent = Math.round((inputTokens / warningThreshold) * 100);
    return {
      inputTokens,
      warningThreshold,
      percent,
      progress: Math.min(100, Math.max(0, (inputTokens / warningThreshold) * 100)),
      warn: (message.warnForChatHistorySize ?? message.WarnForChatHistorySize) === true,
    };
  }
  return null;
};

const contextNumber = localizeLocalizedNumberFormat();

export const chatHistoryUsageLabel = (usage: ChatHistoryUsage) =>
  t('Context: {input} / {threshold} input tokens ({percent}%)', { input: contextNumber.format(usage.inputTokens), threshold: contextNumber.format(usage.warningThreshold), percent: usage.percent });

function DesktopInvocationMenuList({
  searchLabel,
  search,
  onSearchChange,
  scrollable,
  children,
}: {
  searchLabel: string;
  search: string;
  onSearchChange: (value: string) => void;
  scrollable: boolean;
  children: React.ReactNode;
}) {
  useLocalization();
  const items = <>{children}</>;
  return <>
    {scrollable && <TextInput aria-label={searchLabel} placeholder={searchLabel} leftSection={<IconSearch size={15} />} value={search} onChange={(event) => onSearchChange(event.currentTarget.value)} mb="xs" />}
    {scrollable ? <ScrollArea.Autosize className="desktop-chat-invocation-list" mah={360} type="auto">{items}</ScrollArea.Autosize> : items}
  </>;
}

export interface HistoryCompressionOperation {
  status?: string;
  Status?: string;
  errorMessage?: string;
  ErrorMessage?: string;
}

const historyCompressionStatus = (operation: HistoryCompressionOperation | null | undefined) =>
  String(operation?.status ?? operation?.Status ?? '').toLowerCase();

export const chatHistoryCompressionPollInterval = (operation: HistoryCompressionOperation | null | undefined) => {
  const status = historyCompressionStatus(operation);
  return status === 'queued' || status === 'running' ? 10_000 : false;
};

const SCROLL_TO_BOTTOM_THRESHOLD = 80;
type MobileChatActionsPage = 'root' | 'skills' | 'workflows';

const toAttachment = async (file: File): Promise<MessageAttachment> => {
  if (file.size > 5 * 1024 * 1024) throw new Error(t("Attachments may not exceed 5 MB."));
  const base64Data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(file);
  });
  return { attachmentId: crypto.randomUUID(), kind: file.type.startsWith('image/') ? 'Image' : 'Document', mediaType: file.type || 'application/octet-stream', base64Data, fileName: file.name, sizeBytes: file.size };
};

export const isSelectableUserAgent = (agent: Agent) => !agent.kind || agent.kind.toLowerCase() === 'useragent';

export const isChatSelectableSkill = (skill: Skill, currentUserId?: string) => {
  const skillType = String(skill.skillType ?? skill.SkillType ?? '').toLowerCase();
  const availability = String(skill.availability ?? skill.Availability ?? '').toLowerCase();
  const ownerUserId = String(skill.ownerUserId ?? skill.OwnerUserId ?? '');
  return skillType === 'userskill' && (availability === 'global' || (availability === 'user' && Boolean(currentUserId) && ownerUserId === currentUserId));
};

export const skillDescriptionPreview = (description: unknown) => {
  const normalized = String(description ?? '').replace(/\s+/g, ' ').trim();
  const characters = Array.from(normalized);
  return characters.length > 100 ? `${characters.slice(0, 100).join('')}…` : normalized;
};

export const formatChatTime = (message: ChatMessage) => {
  const raw = message.timestamp ?? message.Timestamp ?? message.createdAt ?? message.CreatedAt ?? message.requestedAt ?? message.RequestedAt;
  return typeof raw === 'string' && raw.trim() ? formatDateTime(raw) : '—';
};

export function deletableChatPairIds(messages: readonly ChatMessage[], hasOlderPage = false): Set<string> {
  const runs = new Map<string, ChatMessage[]>();
  for (const message of messages) {
    const runId = String(message.runId ?? message.RunId ?? '').trim();
    if (!runId || message.optimistic) continue;
    const run = runs.get(runId);
    if (run) run.push(message);
    else runs.set(runId, [message]);
  }
  const firstRunId = hasOlderPage ? String(messages[0]?.runId ?? messages[0]?.RunId ?? '') : '';
  const ids = new Set<string>();
  for (const [runId, run] of runs) {
    if (runId === firstRunId || run.length !== 2) continue;
    const question = run.find((message) => messageKind(message) === 'user');
    const answer = run.find((message) => messageKind(message) === 'assistant');
    const questionId = question && idOf(question, 'messageId', 'MessageId', 'id');
    const answerId = answer && idOf(answer, 'messageId', 'MessageId', 'id');
    if (questionId && answerId) { ids.add(questionId); ids.add(answerId); }
  }
  return ids;
}

const questionStatusPresentation = (state: PendingQuestionState) => {
  if (state === 'answered') return { get label() { return t("ANSWERED QUESTION"); }, color: 'var(--mantine-color-teal-text)', icon: <IconCircleCheck size={14} /> };
  if (state === 'dismissed') return { get label() { return t("QUESTION SKIPPED"); }, color: 'var(--mantine-color-gray-text)', icon: <IconPlayerSkipForward size={14} /> };
  if (state === 'cancelled') return { get label() { return t("RUN STOPPED"); }, color: 'var(--mantine-color-red-text)', icon: <IconPlayerStop size={14} /> };
  return { get label() { return t("AGENT QUESTION"); }, color: 'var(--mantine-color-orange-text)', icon: <IconHelpCircle size={14} /> };
};

export function ChatsPage({ initialAgentId, isActive = true, mobileSurface = false }: { initialAgentId?: string; isActive?: boolean; mobileSurface?: boolean }) {
  const location = useLocation(); const navigate = useNavigate();
  const routeParams = new URLSearchParams(location.search);
  const requestedAgent = isActive ? routeParams.get('agentId') : null;
  const requestedChat = isActive ? routeParams.get('chatSessionId') : null;
  const [projectNote, setProjectNote] = useState<{ projectId: string; chatSessionId?: string; content: string; messageId?: string } | null>(null);
  useLocalization();
  const client = useQueryClient();
  const { session } = useAuth();
  const markdownNavigation = useMarkdownNavigation();
  const confirmPersistent = useConfirmation();
  const viewport = useRef<HTMLDivElement>(null);
  const isNearBottom = useRef(true);
  const dragDepth = useRef(0);
  const appliedInitialAgent = useRef<string | undefined>(undefined);
  const appliedProjectLink = useRef('');
  const draftsByAgent = useRef<Record<string, string>>({});
  const attachmentsByAgent = useRef<Record<string, MessageAttachment[]>>({});
  const [agentId, setAgentId] = useState('');
  const accountKey = `${session?.baseUrl ?? ''}:${session?.userId ?? ''}`;
  const chatSessions = useChatSessions(agentId, accountKey, isActive);
  const chatSessionId = chatSessions.selectedId;
  const selectedChat = chatSessions.chats.find((chat) => chat.chatSessionId === chatSessionId);
  useEffect(() => {
    if (requestedAgent && agentId === requestedAgent && requestedChat && appliedProjectLink.current !== location.key) {
      appliedProjectLink.current = location.key;
      chatSessions.select(requestedChat, undefined, true);
      navigate('/chats', { replace: true });
    }
  }, [requestedAgent, requestedChat, agentId, chatSessions, navigate, location.key]);
  const chatKey = `${accountKey}:${agentId}:${chatSessionId}`;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [attachmentDrafts, setAttachmentDrafts] = useState<Record<string, MessageAttachment[]>>({});
  const draft = drafts[chatKey] ?? '';
  const attachments = attachmentDrafts[chatKey] ?? [];
  const setDraft = (value: string | ((previous: string) => string)) => {
    const next = typeof value === 'function' ? value(draftsByAgent.current[chatKey] ?? draft) : value;
    draftsByAgent.current[chatKey] = next;
    setDrafts((current) => ({ ...current, [chatKey]: next }));
  };
  const setAttachments = (value: MessageAttachment[] | ((previous: MessageAttachment[]) => MessageAttachment[])) => {
    const next = typeof value === 'function' ? value(attachmentsByAgent.current[chatKey] ?? attachments) : value;
    attachmentsByAgent.current[chatKey] = next;
    setAttachmentDrafts((current) => ({ ...current, [chatKey]: next }));
  };
  const [dropActive, setDropActive] = useState(false);
  const [memoryOpened, memoryModal] = useDisclosure(false);
  const [memory, setMemory] = useState('');
  const [memoryMode, setMemoryMode] = useState<MarkdownEditorMode>('visual');
  const [memoryAgentId, setMemoryAgentId] = useState('');
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memorySaving, setMemorySaving] = useState(false);
  const [refreshingChats, setRefreshingChats] = useState(false);
  const [mobileChatActionsOpened, mobileChatActions] = useDisclosure(false);
  const [mobileChatActionsPage, setMobileChatActionsPage] = useState<MobileChatActionsPage>('root');
  const [unconfirmedMessages, setUnconfirmedMessages] = useState<Record<string, OptimisticChatEntry[]>>({});
  const [optimisticMessages, setOptimisticMessages] = useState<Record<string, OptimisticChatEntry[]>>({});
  const [localAnswers, setLocalAnswers] = useState<Record<string, LocalQuestionAnswer[]>>({});
  const [workingOverrides, setWorkingOverrides] = useState<Record<string, WorkingOverride>>({});
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [desktopSkillSearch, setDesktopSkillSearch] = useState('');
  const [desktopWorkflowSearch, setDesktopWorkflowSearch] = useState('');
  const [mobileSkillSearch, setMobileSkillSearch] = useState('');
  const [mobileWorkflowSearch, setMobileWorkflowSearch] = useState('');
  const agentsQuery = useQuery({ queryKey: queryKeys.agents, queryFn: api.listAgents });
  const agentOrderQuery = useQuery({ queryKey: queryKeys.agentOrder, queryFn: api.getAgentOrder, networkMode: 'always', retry: false });
  const skillsQuery = useQuery({ queryKey: queryKeys.skills, queryFn: api.listSkills, staleTime: 30_000 });
  const workflowsQuery = useQuery({ queryKey: queryKeys.workflows, queryFn: api.listWorkflows, staleTime: 30_000 });
  const invocationCatalogQuery = useQuery({ queryKey: queryKeys.invocationCatalog(agentId), queryFn: () => api.invocationCatalog(agentId), enabled: Boolean(agentId), staleTime: 30_000 });
  const usageQuery = useQuery({ queryKey: queryKeys.usage, queryFn: api.usageLimit, refetchInterval: 45_000 });
  const agentQuestions = useAgentQuestions();
  const eligibleAgents = useMemo(() => asList<Agent>(agentsQuery.data, 'agents', 'items').filter(isSelectableUserAgent), [agentsQuery.data]);
  const agents = useMemo(() => {
    const order = Array.isArray(agentOrderQuery.data) ? agentOrderQuery.data : [];
    const byId = new Map(eligibleAgents.map((agent) => [idOf(agent, 'agentId', 'id') ?? '', agent]));
    return [...order.map((id) => byId.get(id)).filter((agent): agent is Agent => Boolean(agent)), ...eligibleAgents.filter((agent) => !order.includes(idOf(agent, 'agentId', 'id') ?? ''))];
  }, [agentOrderQuery.data, eligibleAgents]);
  const catalogSkills = asList<Skill>(invocationCatalogQuery.data, 'skills', 'Skills');
  const fallbackSkills = useMemo(() => asList<Skill>(skillsQuery.data, 'skills', 'items').filter((skill) => isChatSelectableSkill(skill, session?.userId)), [session?.userId, skillsQuery.data]);
  const skills = catalogSkills.length ? catalogSkills : fallbackSkills;
  const catalogWorkflows = asList<Record<string, unknown>>(invocationCatalogQuery.data, 'workflows', 'Workflows');
  const fallbackWorkflows = asList<Record<string, unknown>>(workflowsQuery.data, 'templates', 'workflows', 'items');
  const workflows = catalogWorkflows.length ? catalogWorkflows : fallbackWorkflows;
  const skillsError = invocationCatalogQuery.isError && skillsQuery.isError ? errorOf(invocationCatalogQuery.error).message : '';
  const workflowsError = invocationCatalogQuery.isError && workflowsQuery.isError ? errorOf(invocationCatalogQuery.error).message : '';
  const skillMenuIsLong = skills.length > 7;
  const workflowMenuIsLong = workflows.length > 7;
  const filteredSkills = useMemo(() => {
    const query = desktopSkillSearch.trim().toLocaleLowerCase();
    return !query ? skills : skills.filter((skill) => String(skill.name ?? '').toLocaleLowerCase().includes(query));
  }, [desktopSkillSearch, skills]);
  const filteredWorkflows = useMemo(() => {
    const query = desktopWorkflowSearch.trim().toLocaleLowerCase();
    return !query ? workflows : workflows.filter((workflow) => `${String(workflow.name ?? workflow.Name ?? '')} ${String(workflow.shortName ?? workflow.ShortName ?? '')}`.toLocaleLowerCase().includes(query));
  }, [desktopWorkflowSearch, workflows]);
  const filteredMobileSkills = useMemo(() => {
    const query = mobileSkillSearch.trim().toLocaleLowerCase();
    return !query ? skills : skills.filter((skill) => String(skill.name ?? '').toLocaleLowerCase().includes(query));
  }, [mobileSkillSearch, skills]);
  const filteredMobileWorkflows = useMemo(() => {
    const query = mobileWorkflowSearch.trim().toLocaleLowerCase();
    return !query ? workflows : workflows.filter((workflow) => `${String(workflow.name ?? workflow.Name ?? '')} ${String(workflow.shortName ?? workflow.ShortName ?? '')}`.toLocaleLowerCase().includes(query));
  }, [mobileWorkflowSearch, workflows]);
  const insertSkillInvocation = (name: string) => setDraft((value) => `/${name} ${value}`);
  const insertWorkflowInvocation = (command: string) => setDraft((value) => {
    const remainder = value.replace(/^\s*\/(?:workflow\s+\S+|[^\s]+)\s*/i, '');
    return `${command} ${remainder}`;
  });
  const openMobileChatActions = () => {
    setMobileChatActionsPage('root');
    setMobileSkillSearch('');
    setMobileWorkflowSearch('');
    mobileChatActions.open();
  };
  const closeMobileChatActions = () => {
    mobileChatActions.close();
    setMobileChatActionsPage('root');
    setMobileSkillSearch('');
    setMobileWorkflowSearch('');
  };

  useEffect(() => {
    if (!agents.length) {
      setAgentId('');
      return;
    }
    const initialChanged = appliedInitialAgent.current !== initialAgentId;
    appliedInitialAgent.current = initialAgentId;
    setAgentId((current) => {
      if (requestedAgent && agents.some((agent) => idOf(agent, 'agentId', 'id') === requestedAgent)) return requestedAgent;
      if (initialAgentId && (initialChanged || !current) && agents.some((agent) => idOf(agent, 'agentId', 'id') === initialAgentId)) return initialAgentId;
      if (agents.some((agent) => idOf(agent, 'agentId', 'id') === current)) return current;
      return idOf(agents[0]!, 'agentId', 'id') ?? '';
    });
  }, [agents, initialAgentId, requestedAgent]);

  useEffect(() => {
    const preventFileNavigation = (event: DragEvent) => {
      if (Array.from(event.dataTransfer?.types ?? []).includes('Files')) event.preventDefault();
    };
    window.addEventListener('dragover', preventFileNavigation);
    window.addEventListener('drop', preventFileNavigation);
    return () => {
      window.removeEventListener('dragover', preventFileNavigation);
      window.removeEventListener('drop', preventFileNavigation);
    };
  }, []);

  const selectedAgent = agents.find((agent) => idOf(agent, 'agentId', 'id') === agentId);
  const messagesQuery = useInfiniteQuery({
    queryKey: queryKeys.messages(agentId, chatSessionId, accountKey),
    queryFn: ({ pageParam }) => pageParam === undefined
      ? api.getChatMessages(agentId, chatSessionId)
      : api.getChatMessages(agentId, chatSessionId, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page, _pages, _pageParam, pageParams) => {
      const cursor = olderMessagesCursor(page);
      return cursor && !pageParams.includes(cursor) ? cursor : undefined;
    },
    enabled: Boolean(agentId && chatSessionId) && isActive,
    refetchInterval: isActive ? 4_000 : false,
    retry: false,
  });
  const compressionQuery = useQuery({
    queryKey: ['chat-history-compression', accountKey, agentId, chatSessionId],
    queryFn: () => api.getChatHistoryCompression(agentId, chatSessionId),
    enabled: Boolean(agentId && chatSessionId) && isActive,
    refetchInterval: (query) => chatHistoryCompressionPollInterval(query.state.data as HistoryCompressionOperation | null | undefined),
    retry: false,
  });
  const compression = compressionQuery.data as HistoryCompressionOperation | null | undefined;
  const compressionStatus = historyCompressionStatus(compression);
  const compressing = compressionStatus === 'queued' || compressionStatus === 'running';
  const lastCompressionStatus = useRef<Record<string, string>>({});
  useEffect(() => {
    const previous = lastCompressionStatus.current[chatKey];
    lastCompressionStatus.current[chatKey] = compressionStatus;
    if (compressionStatus === 'succeeded' && previous && previous !== 'succeeded') {
      void client.invalidateQueries({ queryKey: queryKeys.messages(agentId, chatSessionId, accountKey) });
      notifications.show({ color: 'parrot', get message() { return t("Chat history compressed."); } });
    }
    if (compressionStatus === 'failed' && previous !== 'failed') {
      notifications.show({ color: 'red', get title() { return t("Compression failed"); }, message: String(compression?.errorMessage ?? compression?.ErrorMessage ?? t('Chat history was not changed.')) });
    }
  }, [accountKey, agentId, chatSessionId, chatKey, client, compression?.ErrorMessage, compression?.errorMessage, compressionStatus]);
  const serverMessages = useMemo(() => mergeChatMessagePages(messagesQuery.data?.pages ?? []), [messagesQuery.data]);
  const latestServerMessages = useMemo(() => chatMessagePage(messagesQuery.data?.pages[0]), [messagesQuery.data]);
  const hasOlderMessagePage = messagesQuery.hasNextPage;
  const deletableIds = useMemo(() => deletableChatPairIds(serverMessages, hasOlderMessagePage), [serverMessages, hasOlderMessagePage]);
  const chatHistoryUsage = useMemo(() => chatHistoryUsageFromMessages(latestServerMessages), [latestServerMessages]);
  const currentOptimistic = useMemo(() => optimisticMessages[chatKey] ?? [], [chatKey, optimisticMessages]);
  const reconciled = useMemo(() => reconcileOptimisticMessages(latestServerMessages, currentOptimistic), [currentOptimistic, latestServerMessages]);
  const persistedAnswers = useMemo(() => serverMessages.filter((message) => messageKind(message) === 'answer').map((message) => ({
    questionId: String(message.questionId ?? message.QuestionId ?? parseAnswerDisplay(messageContent(message))?.questionId ?? ''),
    runId: String(message.runId ?? message.RunId ?? ''),
  })), [serverMessages]);
  const visibleLocalAnswers = useMemo(() => (localAnswers[chatKey] ?? []).filter((answer) => !persistedAnswers.some((persisted) =>
    (persisted.questionId && persisted.questionId === answer.questionId) || (!persisted.questionId && persisted.runId && persisted.runId === answer.runId))), [chatKey, localAnswers, persistedAnswers]);
  const messages = useMemo(() => chronologicalMessages([
    ...serverMessages,
    ...reconciled.unconfirmed.map((entry) => entry.message),
    ...visibleLocalAnswers.map((answer) => answer.message),
  ]), [reconciled.unconfirmed, serverMessages, visibleLocalAnswers]);
  useEffect(() => {
    if (!reconciled.confirmedIds.size) return;
    setOptimisticMessages((current) => ({
      ...current,
      [chatKey]: (current[chatKey] ?? []).filter((entry) => !reconciled.confirmedIds.has(entry.clientId)),
    }));
  }, [chatKey, reconciled.confirmedIds]);
  const olderScroll = useRef<{
    chatKey: string; row?: HTMLElement; offset: number; height: number; top: number;
  } | null>(null);
  const initialScrollChat = useRef('');
  const captureOlderScroll = useCallback(() => {
    const element = viewport.current;
    if (!element) return;
    const top = element.getBoundingClientRect().top;
    const row = Array.from(element.querySelectorAll<HTMLElement>('.chat-message-row'))
      .find((item) => item.getBoundingClientRect().bottom > top);
    olderScroll.current = { chatKey, row, offset: row ? row.getBoundingClientRect().top - top : 0,
      height: element.scrollHeight, top: element.scrollTop };
  }, [chatKey]);
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = messagesQuery;
  const loadOlderMessages = useCallback((retry = false) => {
    if (!isActive || !chatSessionId || !hasNextPage || isFetching || olderScroll.current?.chatKey === chatKey
      || (isFetchNextPageError && !retry)) return;
    captureOlderScroll();
    isNearBottom.current = false;
    void fetchNextPage({ cancelRefetch: false });
  }, [isActive, chatSessionId, hasNextPage, isFetching, isFetchNextPageError, chatKey, captureOlderScroll, fetchNextPage]);
  const fillMessageViewport = useCallback(() => {
    const element = viewport.current;
    // A hidden route (and jsdom) has no measurable viewport.
    if (element && element.clientHeight > 0 && element.scrollHeight <= element.clientHeight) loadOlderMessages();
  }, [loadOlderMessages]);
  useLayoutEffect(() => {
    const anchor = olderScroll.current;
    if (!anchor) return;
    if (anchor.chatKey !== chatKey) { olderScroll.current = null; return; }
    if (messagesQuery.isFetchingNextPage) return;
    const element = viewport.current;
    if (element) {
      element.scrollTop = anchor.row?.isConnected
        ? element.scrollTop + anchor.row.getBoundingClientRect().top - element.getBoundingClientRect().top - anchor.offset
        : anchor.top + element.scrollHeight - anchor.height;
    }
    olderScroll.current = null;
  }, [chatKey, messagesQuery.data, messagesQuery.isFetchingNextPage]);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!isActive || messagesQuery.isPending || !element || initialScrollChat.current === chatKey) return;
    initialScrollChat.current = chatKey;
    isNearBottom.current = true;
    // Open at the newest message without scrolling through (and fetching) older pages.
    element.scrollTop = element.scrollHeight;
  }, [chatKey, isActive, messagesQuery.isPending]);
  useEffect(() => { fillMessageViewport(); }, [fillMessageViewport, messagesQuery.data]);
  const updateScrollToBottomState = useCallback((element = viewport.current) => {
    if (!element) return;
    const canScroll = element.scrollHeight > element.clientHeight;
    const distanceFromBottom = element.scrollHeight - element.clientHeight - element.scrollTop;
    const nextIsNearBottom = !canScroll || distanceFromBottom <= SCROLL_TO_BOTTOM_THRESHOLD;
    isNearBottom.current = nextIsNearBottom;
    setShowScrollToBottom(canScroll && !nextIsNearBottom);
  }, []);
  const scrollToBottom = useCallback(() => {
    const element = viewport.current;
    if (!element) return;
    isNearBottom.current = true;
    setShowScrollToBottom(false);
    element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' });
  }, []);
  useEffect(() => {
    isNearBottom.current = true;
    setShowScrollToBottom(false);
  }, [chatKey]);
  const usageStatus = usageQuery.data as UsageLimitStatus | undefined;
  const blocked = Boolean(usageStatus?.blocked ?? usageStatus?.isBlocked) || Boolean(usageStatus && usageState(usageStatus) === 'Exceeded');
  const inputLocked = blocked || compressing || !chatSessionId;
  const selectAgent = (nextAgentId: string) => {
    if (!nextAgentId || nextAgentId === agentId) return;
    draftsByAgent.current[chatKey] = draft;
    attachmentsByAgent.current[chatKey] = attachments;
    setAgentId(nextAgentId);

  };
  const compressionMutation = useMutation({
    mutationFn: (target: { agentId: string; chatSessionId: string }) => api.startChatHistoryCompression(target.agentId, target.chatSessionId),
    onSuccess: (operation, target) => {
      client.setQueryData(['chat-history-compression', accountKey, target.agentId, target.chatSessionId], operation);
      notifications.show({ color: 'parrot', get message() { return t("Chat-history compression started."); } });
    },
    onError: (error) => notifications.show({ color: 'red', get title() { return t("Compression not started"); }, message: errorOf(error).message }),
  });
  const confirmCompression = async () => {
    if (compressing || compressionMutation.isPending) return;
    const confirmed = await confirmPersistent({
      get title() { return t("Compress chat history?"); },
      get message() { return t("Your visible transcript and attachments stay unchanged. Older context is summarized while the latest four user-led turns remain verbatim. Very long chats may use multiple LLM calls and count toward usage."); },
      get confirmLabel() { return t("Compress"); },
    });
    if (confirmed) compressionMutation.mutate({ agentId, chatSessionId });
  };
  const agentOrderScope = useRef<string | null>(null);
  useEffect(() => {
    agentOrderScope.current = accountKey;
    return () => { agentOrderScope.current = null; };
  }, [accountKey]);
  const saveAgentOrder = useMutation({
    scope: { id: 'agent-order' },
    mutationFn: ({ order, account }: { order: string[]; account: string }) => agentOrderScope.current === account ? api.saveAgentOrder(order) : Promise.resolve(),
    onError: (error, { account }) => {
      if (agentOrderScope.current === account) notifications.show({ color: 'orange', get title() { return t("Agent order not saved"); }, message: errorOf(error).message });
    },
  });
  const reorderAgent = (sourceId: string, targetId: string) => {
    if (!sourceId || sourceId === targetId) return;
    const order = agents.map((agent) => idOf(agent, 'agentId', 'id') ?? '').filter(Boolean);
    const sourceIndex = order.indexOf(sourceId); const targetIndex = order.indexOf(targetId);
    if (sourceIndex < 0 || targetIndex < 0) return;
    order.splice(targetIndex, 0, order.splice(sourceIndex, 1)[0]!);
    client.setQueryData(queryKeys.agentOrder, order);
    saveAgentOrder.mutate({ order, account: accountKey });
  };
  const send = useMutation({
    mutationFn: (outgoing: OptimisticChatEntry) => api.sendChatMessage({ agentId: outgoing.agentId, chatSessionId: outgoing.chatSessionId, message: outgoing.requestText, attachments: outgoing.attachments }),
    onSuccess: (_result, outgoing) => { void client.invalidateQueries({ queryKey: queryKeys.messages(outgoing.agentId, outgoing.chatSessionId, accountKey) }); },
    onError: (error, outgoing) => {
      setOptimisticMessages((current) => ({ ...current, [outgoing.scopeKey!]: (current[outgoing.scopeKey!] ?? []).filter((entry) => entry.clientId !== outgoing.clientId) }));
      setWorkingOverrides((current) => ({ ...current, [outgoing.scopeKey!]: { ...current[outgoing.scopeKey!], value: false, knownServerIds: outgoing.knownServerIds, knownServerCount: outgoing.knownServerCount } }));
      if (errorOf(error).code === 'stale_session') return;
      setUnconfirmedMessages((current) => ({ ...current, [outgoing.scopeKey!]: [...(current[outgoing.scopeKey!] ?? []), outgoing] }));
      const hasNewInput = Boolean(draftsByAgent.current[outgoing.scopeKey!] || attachmentsByAgent.current[outgoing.scopeKey!]?.length);
      if (!hasNewInput) {
        draftsByAgent.current[outgoing.scopeKey!] = outgoing.requestText;
        attachmentsByAgent.current[outgoing.scopeKey!] = outgoing.attachments;
        setDrafts((current) => ({ ...current, [outgoing.scopeKey!]: outgoing.requestText }));
        setAttachmentDrafts((current) => ({ ...current, [outgoing.scopeKey!]: outgoing.attachments }));
      }
      notifications.show({ color: 'red', title: errorOf(error).code === 'outcome_unknown' ? t("Message delivery unconfirmed") : t("Message not sent"), message: errorOf(error).message });
    },
  });
  const deleteMessagePair = useMutation({
    mutationFn: (target: { agentId: string; chatSessionId: string; messageId: string; accountKey: string }) =>
      api.deleteChatMessagePair(target.agentId, target.chatSessionId, target.messageId),
    onSuccess: async (_result, target) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.messages(target.agentId, target.chatSessionId, target.accountKey) }),
        client.invalidateQueries({ queryKey: ['chat-sessions', target.accountKey, target.agentId] }),
      ]);
      notifications.show({ color: 'parrot', get message() { return t("Question and answer deleted."); } });
    },
    onError: (error) => notifications.show({ color: 'red', get title() { return t("Messages could not be deleted"); }, message: errorOf(error).message }),
  });
  const confirmDeleteMessagePair = async (messageId: string) => {
    if (!messageId || !deletableIds.has(messageId) || deleteMessagePair.isPending || agentWorking || compressing || !chatSessionId) return;
    const target = { agentId, chatSessionId, messageId, accountKey };
    const confirmed = await confirmPersistent({
      get title() { return t("Delete question and answer?"); },
      get message() { return t("Permanently delete this question and its agent answer from the chat and future agent context? This cannot be undone. Technical run and usage records remain."); },
      get confirmLabel() { return t("Delete both messages"); },
    });
    if (confirmed) deleteMessagePair.mutate(target);
  };
  const copyMessage = async (content: string) => {
    try {
      await copyTextToClipboard(content);
      notifications.show({ color: 'parrot', get message() { return t("Message copied to clipboard."); } });
    } catch (error) {
      notifications.show({ color: 'red', get title() { return t("Message could not be copied"); }, message: errorOf(error).message });
    }
  };
  const submit = () => {
    const requestText = draft.trim();
    if (backendWritesBlocked()) return;
    if ((!requestText && !attachments.length) || inputLocked || send.isPending) return;
    const timestamp = new Date().toISOString();
    const clientId = crypto.randomUUID();
    const knownServerIds = latestServerMessages.map((message) => idOf(message, 'messageId', 'MessageId', 'id') ?? '').filter(Boolean);
    const sentAttachments = [...attachments];
    const displayText = requestText || (sentAttachments.length === 1 ? t('Sent an attachment: {name}', { name: sentAttachments[0]!.fileName }) : t('Sent {count} attachments', { count: sentAttachments.length }));
    const outgoing: OptimisticChatEntry = {
      clientId,
      agentId,
      chatSessionId,
      scopeKey: chatKey,
      requestText,
      attachments: sentAttachments,
      timestamp,
      knownServerIds,
      knownServerCount: latestServerMessages.length,
      message: { messageId: clientId, optimisticId: clientId, optimistic: true, role: 'user', kind: 'User', content: displayText, timestamp, attachments: sentAttachments },
    };
    setDraft('');
    setAttachments([]);
    draftsByAgent.current[chatKey] = '';
    attachmentsByAgent.current[chatKey] = [];
    setOptimisticMessages((current) => ({ ...current, [chatKey]: [...(current[chatKey] ?? []), outgoing] }));
    client.setQueryData(queryKeys.chatActivity(agentId, chatSessionId, accountKey), { state: 'thinking' });
    void client.invalidateQueries({ queryKey: queryKeys.chatActivity(agentId, chatSessionId, accountKey) });
    setWorkingOverrides((current) => ({ ...current, [chatKey]: { value: true, knownServerIds, knownServerCount: latestServerMessages.length, startedAt: timestamp } }));
    send.mutate(outgoing);
  };
  const serverSnapshot = () => ({
    knownServerIds: latestServerMessages.map((message) => idOf(message, 'messageId', 'MessageId', 'id') ?? '').filter(Boolean),
    knownServerCount: latestServerMessages.length,
  });
  const setAgentWorking = (value: boolean, runId?: string) => {
    client.setQueryData(queryKeys.chatActivity(agentId, chatSessionId, accountKey), { state: value ? 'thinking' : 'idle', runId });
    if (value) void client.invalidateQueries({ queryKey: queryKeys.chatActivity(agentId, chatSessionId, accountKey) });
    setWorkingOverrides((current) => ({ ...current, [chatKey]: { value, ...serverSnapshot(), startedAt: new Date().toISOString(), runId } }));
  };
  const submitQuestion = async (prompt: AgentQuestionPrompt, submission: QuestionSubmission) => {
    if (inputLocked) {
      notifications.show({ color: 'red', message: String(usageStatus?.message ?? t('Agent activity is unavailable until your usage limit resets.')) });
      return;
    }
    try {
      const result = await agentQuestions.answer.mutateAsync(submission);
      if (result.alreadyResolved) return;
      const timestamp = new Date().toISOString();
      const content = JSON.stringify({
        status: 'answered',
        questionId: prompt.questionId,
        answers: submission.answers.map((answer) => ({
          header: prompt.questions.find((question) => question.index === answer.questionIndex)?.header ?? '',
          selectedLabels: answer.selectedLabels,
          customText: answer.customText ?? null,
        })),
      });
      setLocalAnswers((current) => ({
        ...current,
        [chatKey]: [...(current[chatKey] ?? []), {
          questionId: prompt.questionId,
          runId: prompt.runId,
          message: { messageId: `answer-${prompt.questionId}`, optimistic: true, role: 'user', kind: 'UserAnswer', content, questionId: prompt.questionId, runId: prompt.runId, timestamp },
        }],
      }));
      setAgentWorking(true, prompt.runId);
    } catch {
      // The shared mutation displays the sanitized failure and restores the question.
    }
  };
  const skipQuestion = async (prompt: AgentQuestionPrompt) => {
    if (compressing) return;
    if (!confirm(t("Skip this question? The agent will continue using its own assumptions."))) return;
    try {
      const result = await agentQuestions.skip.mutateAsync({ questionId: prompt.questionId, runId: prompt.runId });
      if (!result.alreadyResolved) setAgentWorking(true, prompt.runId);
    } catch {
      // The shared mutation displays the sanitized failure and restores the question.
    }
  };
  const stopQuestion = async (prompt: AgentQuestionPrompt) => {
    if (compressing) return;
    if (!confirm(t("Stop this run? The agent will abandon the task it is waiting on. This cannot be undone."))) return;
    try {
      await agentQuestions.stop.mutateAsync({ questionId: prompt.questionId, runId: prompt.runId });
      setAgentWorking(false);
    } catch {
      // The shared mutation displays the sanitized failure and restores the question.
    }
  };
  const resolutionFor = (prompt: AgentQuestionPrompt): PendingQuestionState => {
    const local = agentQuestions.resolutions[prompt.questionId];
    if (local) return local;
    const persisted = messages.some((message) => {
      if (messageKind(message) !== 'answer') return false;
      const display = parseAnswerDisplay(messageContent(message));
      const questionId = String(message.questionId ?? message.QuestionId ?? display?.questionId ?? '');
      const runId = String(message.runId ?? message.RunId ?? '');
      return questionId ? questionId === prompt.questionId : Boolean(runId && runId === prompt.runId);
    });
    return persisted ? 'answered' : 'pending';
  };
  const workingOverride = workingOverrides[chatKey];
  const hasNewAgentOutput = Boolean(workingOverride && latestServerMessages.some((message, index) => {
    const kind = messageKind(message);
    if (kind !== 'assistant' && kind !== 'question') return false;
    const id = idOf(message, 'messageId', 'MessageId', 'id');
    return id ? !workingOverride.knownServerIds.includes(id) : index >= workingOverride.knownServerCount;
  }));
  const serverWorking = Boolean(chatSessions.chats.find((chat) => chat.chatSessionId === chatSessionId)?.isWorking);
  const agentWorking = serverWorking || Boolean(workingOverride?.value && !hasNewAgentOutput);
  const activityQuery = useQuery({
    queryKey: queryKeys.chatActivity(agentId, chatSessionId, accountKey),
    queryFn: () => api.getChatActivity(agentId, chatSessionId),
    enabled: Boolean(agentId && chatSessionId && isActive && agentWorking && !compressing),
    refetchInterval: (query) => {
      if (query.state.error && Number(errorOf(query.state.error).status) === 404) return false;
      const current = query.state.data as ChatActivityStatus | undefined;
      if (current?.state === 'idle' && (!workingOverride?.value || activityCompletesOverride(current, workingOverride))) return false;
      if (current?.state === 'waiting' && !workingOverride?.value) return false;
      return 1_000;
    },
    retry: false,
    staleTime: 0,
  });
  const activity = activityQuery.data as ChatActivityStatus | undefined;
  const activityMatchesOverride = !workingOverride?.value || !activity?.runCreatedAt || !workingOverride.startedAt
    || activity.runId === workingOverride.runId
    || Date.parse(activity.runCreatedAt) >= Date.parse(workingOverride.startedAt) - 1_000;
  const latestKind = messages.length ? messageKind(messages[messages.length - 1]!) : 'other';
  const completedOverrideRun = activityCompletesOverride(activity, workingOverride);
  const showActivity = !compressing && !hasNewAgentOutput && agentWorking
    && (latestKind === 'user' || latestKind === 'answer' || Boolean(workingOverride?.value))
    && !(activity?.state === 'idle' && (!workingOverride?.value || completedOverrideRun))
    && !(activity?.state === 'waiting' && !workingOverride?.value);
  const activityToolName = activityMatchesOverride && activity?.state === 'tool' ? activity.toolName : undefined;
  useEffect(() => {
    if (isNearBottom.current && !olderScroll.current) scrollToBottom();
    else updateScrollToBottomState();
  }, [agentWorking, messages, scrollToBottom, updateScrollToBottomState]);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const content = element.firstElementChild;
    const observer = new ResizeObserver(() => {
      if (isNearBottom.current && !olderScroll.current) scrollToBottom();
      else updateScrollToBottomState(element);
      fillMessageViewport();
    });
    observer.observe(element);
    if (content) observer.observe(content);
    return () => observer.disconnect();
  }, [chatKey, scrollToBottom, updateScrollToBottomState, fillMessageViewport]);
  const addFiles = async (files: File[]) => {
    if (compressing) return;
    try {
      const added = await Promise.all(files.map(toAttachment));
      setAttachments((current) => [...current, ...added]);
    } catch (error) {
      notifications.show({ color: 'red', message: errorOf(error).message });
    }
  };
  const selectFiles = async () => {
    if (compressing) return;
    try {
      const added = await api.selectAttachments();
      setAttachments((current) => [...current, ...added]);
    } catch (error) {
      notifications.show({ color: 'red', message: errorOf(error).message });
    }
  };
  const openMemory = async () => {
    const targetAgentId = agentId;
    setMemoryAgentId(targetAgentId);
    setMemoryMode('visual');
    setMemory('');
    setMemoryLoading(true);
    memoryModal.open();
    try {
      const value = await api.getAgentMemory(targetAgentId) as Record<string, unknown>;
      setMemory(String(value.memory ?? value.content ?? value.text ?? ''));
    } catch (error) {
      notifications.show({ color: 'red', message: errorOf(error).message });
    } finally {
      setMemoryLoading(false);
    }
  };
  const saveMemory = async () => {
    if (!memoryAgentId || memoryLoading || memorySaving) return;
    setMemorySaving(true);
    try {
      const saved = await api.saveAgentMemory(memoryAgentId, memory) as Record<string, unknown>;
      if (typeof saved?.memory === 'string') setMemory(saved.memory);
      memoryModal.close();
      notifications.show({ color: 'parrot', get message() { return t("Agent memory saved."); } });
    } catch (error) {
      notifications.show({ color: 'red', message: errorOf(error).message });
    } finally {
      setMemorySaving(false);
    }
  };
  const refreshChats = async () => {
    if (refreshingChats) return;
    setRefreshingChats(true);
    try {
      await Promise.all([agentsQuery.refetch(), chatSessions.query.refetch()]);
    } finally {
      setRefreshingChats(false);
    }
  };
  const fileDrag = (event: React.DragEvent) => Array.from(event.dataTransfer.types).includes('Files');

  if (agentsQuery.isLoading) return <LoadingState label={t("Loading your agents…")} />;
  if (agentsQuery.error && !agentsQuery.data) return <div className="page"><ErrorState error={agentsQuery.error} retry={() => void agentsQuery.refetch()} /></div>;
  if (!agents.length) return <div className="page"><EmptyState title={t("No assigned agents")} message={t("Once an administrator assigns a User Agent to you, it will appear here.")} /></div>;

  return <div className="page" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
    <PageHeader title={t("Chats")} actions={<>
      <PageRefreshButton loading={refreshingChats} onClick={() => void refreshChats()} />
      <IconAction label={t("Agent memory")} size="lg" variant="subtle" onClick={() => void openMemory()}><IconBrain /></IconAction>

    </>} />
    <ChatAgentStrip key={accountKey} agents={agents} selectedId={agentId} reorderDisabled={agentOrderQuery.isPending} onSelect={selectAgent} onMove={reorderAgent} />
    <div className={mobileSurface ? 'chat-session-layout chat-session-layout--mobile' : 'chat-session-layout'}>
      <ChatSessions key={`${accountKey}:${agentId}`} state={chatSessions} agentId={agentId} mobile={mobileSurface} active={isActive} compressingChatId={compressing ? chatSessionId : undefined} workingChatId={agentWorking ? chatSessionId : undefined} onDeleted={(id) => {
        const key = `${accountKey}:${agentId}:${id}`;
        setDrafts((current) => { const next = { ...current }; delete next[key]; return next; });
        setAttachmentDrafts((current) => { const next = { ...current }; delete next[key]; return next; });
        setOptimisticMessages((current) => { const next = { ...current }; delete next[key]; return next; });
        client.removeQueries({ queryKey: queryKeys.messages(agentId, id, accountKey) });
        client.removeQueries({ queryKey: queryKeys.chatUsage(agentId, id, accountKey) });
      }} />
      <div className="chat-session-conversation">
      {projectNote && <ProjectNoteDialog {...projectNote} onClose={() => setProjectNote(null)} />}
      {!chatSessionId ? <EmptyState title={t("No chat selected")} message={t("Create a new chat to start a conversation.")} /> : <>
      <div className="content-heading" data-testid="chat-heading">
        <Text fw={600} className="content-heading__title">{selectedChat?.title}</Text>
        <div className="content-heading__actions">
          <ChatUsageIndicator key={`usage:${chatKey}`} agentId={agentId} chatSessionId={chatSessionId} accountKey={accountKey}
            usage={chatHistoryUsage} contextLabel={chatHistoryUsage ? chatHistoryUsageLabel(chatHistoryUsage) : null}
            compressing={compressing} isActive={isActive} mobile={mobileSurface} onCompress={() => void confirmCompression()} />
          <BackendAction><IconAction label={t("Clear history")} disabled={compressing || !chatSessionId} size="lg" color="red" variant="subtle" onClick={async () => { if (await confirmPersistent({ get title() { return t("Clear chat history?"); }, get message() { return t("Permanently clear this chat’s conversation history? This cannot be undone."); }, get confirmLabel() { return t("Clear history"); } })) { await api.clearChatHistory(agentId, chatSessionId); void messagesQuery.refetch(); } }}><IconTrash /></IconAction></BackendAction>
          {selectedChat && <ChatProject key={`project:${chatKey}`} chat={{ ...selectedChat, isWorking: selectedChat.isWorking || agentWorking }} agentId={agentId} active={isActive} compressing={compressing} />}
        </div>
      </div>
    {compressing && <Alert color="accent" mb="sm" icon={<Loader size={18} />} title={t("Compressing chat history…")}>{t("Message input and chat actions are temporarily locked for this chat. You can switch to another chat.")}</Alert>}
    {chatHistoryUsage?.warn && <Alert color="orange" mb="sm" icon={<IconAlertTriangle size={18} />} title={t("Chat history may need a refresh")}>
      {contextNumber.format(chatHistoryUsage.inputTokens)}  {t("input tokens - threshold")} {contextNumber.format(chatHistoryUsage.warningThreshold)}{t(". Use the context indicator above to compress it.")} </Alert>}
    <Paper
      data-testid="chat-drop-target"
      className="chat-surface chat-drop-target"
      style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
      onDragEnter={(event) => { if (compressing || !fileDrag(event)) return; event.preventDefault(); dragDepth.current += 1; setDropActive(true); }}
      onDragOver={(event) => { if (compressing || !fileDrag(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }}
      onDragLeave={(event) => { if (!dropActive) return; event.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDropActive(false); }}
      onDrop={(event) => { event.preventDefault(); event.stopPropagation(); dragDepth.current = 0; setDropActive(false); if (!compressing && fileDrag(event)) void addFiles(Array.from(event.dataTransfer.files)); }}
    >
      {dropActive && <div className="chat-drop-overlay" role="status"><Stack align="center" gap="xs"><IconUpload size={38} color="var(--op-accent)" /><Text fw={700}>{t("Drop files to attach")}</Text><Text size="sm" c="dimmed">{t("Files are kept in memory until you send the message.")}</Text></Stack></div>}
      <div className="chat-scroll-region">
        <ScrollArea
          viewportRef={viewport}
          viewportProps={{
            'aria-label': t("Conversation messages"),
            onScroll: (event) => {
              updateScrollToBottomState(event.currentTarget);
              if (olderScroll.current?.chatKey === chatKey) captureOlderScroll();
              if (event.currentTarget.scrollTop <= 80) loadOlderMessages();
            },
          }}
          style={{ height: '100%' }}
          p="lg"
        >
        {messagesQuery.isFetchingNextPage && <Group role="status" justify="center" mb="sm"><Loader size="sm" /><Text size="sm">{t("Loading older messages…")}</Text></Group>}
        {messagesQuery.isFetchNextPageError && <Alert color="orange" mb="sm" title={t("Older messages could not be loaded")}>
          <Button variant="subtle" size="xs" onClick={() => loadOlderMessages(true)}>{t("Retry loading older messages")}</Button>
        </Alert>}
        {messagesQuery.isPending && <LoadingState label={t("Loading conversation…")} />}
        {!messagesQuery.isPending && !messagesQuery.isError && !messages.length && <EmptyState title={t("Start a conversation")} message={t("Ask a question, share a file, or invoke one of your available skills.")} />}
        <Stack gap="md">{messages.map((message, index) => {
          const kind = messageKind(message);
          const user = isUserMessage(message);
          const questionPresentation = user ? undefined : agentQuestionMessagePresentation(message);
          const prompt = questionPresentation?.prompt;
          const matchingPendingQuestion = prompt ? agentQuestions.pending.find((question) => {
            const pendingPrompt = questionPromptFromPending(question);
            return pendingPrompt?.questionId === prompt.questionId;
          }) ?? agentQuestions.pending.find((question) => {
            const pendingPrompt = questionPromptFromPending(question);
            return pendingPrompt?.runId === prompt.runId;
          }) : undefined;
          const questionAsker = prompt ? questionAskerFromMessage(message, matchingPendingQuestion) : undefined;
          const messageAgent = questionAsker
            ? { agentId: questionAsker.askingAgentId, displayName: questionAsker.displayName } as Agent
            : selectedAgent;
          const answerDisplay = kind === 'answer' ? parseAnswerDisplay(messageContent(message)) : undefined;
          const resolution = prompt ? resolutionFor(prompt) : 'pending';
          const presentation = prompt ? questionStatusPresentation(resolution) : undefined;
          const rawContent = prompt
            ? [questionPresentation?.content, resolution === 'pending' ? undefined : questionPromptText(prompt)].filter(Boolean).join('\n\n')
            : answerDisplay?.displayText ?? messageContent(message);
          const content = user ? rawContent : normalizeAssistantChatMarkdown(rawContent);
          const messageId = idOf(message, 'messageId', 'MessageId', 'id');
          const messageTime = formatChatTime(message);
          return <Group key={messageId ?? index} className={`chat-message-row chat-message-row--${user ? 'user' : 'assistant'}`} align="flex-end" wrap="nowrap" justify={user ? 'flex-end' : 'flex-start'}>
            {!user && <AgentAvatar agent={messageAgent} color="accent" />}
            <div className={`chat-message-content chat-message-content--${user ? 'user' : 'assistant'}${prompt ? ' chat-message-content--question' : ''}`}>
            <Paper className={`chat-message-bubble chat-message-bubble--${user ? 'user' : 'assistant'}${prompt ? ' chat-message-bubble--question' : ''}`}>
              {presentation && <Group gap={6} mb="xs" className="chat-question-header" style={{ color: presentation.color }}>{presentation.icon}<Text inherit>{presentation.label} · {questionAsker?.displayName.toLocaleUpperCase()}</Text></Group>}
              {answerDisplay && <Group gap={6} mb="xs" className="chat-question-header chat-question-header--answer"><IconCircleCheck size={14} /><Text inherit>{t("SUBMITTED RESPONSE")}</Text></Group>}
              <Markdown
                value={content}
                breaks
                wikiLinks
                {...markdownNavigation}
              />
              {message.attachments?.length ? <Group gap={6} mt="xs">{message.attachments.map((attachment) => <Badge key={attachment.attachmentId ?? attachment.fileName} size="xs" variant="light" color={user ? undefined : 'accent'} style={user ? { color: 'inherit', background: 'color-mix(in srgb, var(--op-chat-user-text) 12%, transparent)' } : undefined} leftSection={attachment.kind.toLowerCase() === 'image' ? <IconPhoto size={11} /> : <IconPaperclip size={11} />}>{attachment.fileName}</Badge>)}</Group> : null}
              {prompt && resolution === 'pending' && <>
                <div className="chat-question-divider" />
                <AgentQuestionForm prompt={prompt} isSubmitting={compressing || agentQuestions.isBusy(prompt.questionId)} onSubmit={(submission) => submitQuestion(prompt, submission)} />
                <Group gap="xs" mt={2}>
                  <BackendAction><IconAction label={t("Skip question")} size="sm" variant="subtle" color="gray" disabled={compressing || agentQuestions.isBusy(prompt.questionId)} onClick={() => void skipQuestion(prompt)}><IconPlayerSkipForward size={14} /></IconAction></BackendAction>
                  <BackendAction><IconAction label={t("Stop run")} size="sm" variant="subtle" color="red" disabled={compressing || agentQuestions.isBusy(prompt.questionId)} onClick={() => void stopQuestion(prompt)}><IconPlayerStop size={14} /></IconAction></BackendAction>
                </Group>
              </>}
              <Group className="chat-message-footer" justify="space-between" wrap="wrap" gap={6}>
                {selectedChat?.projectId && content && <BackendAction><Button className="chat-message-action" size="compact-xs" variant="subtle" onClick={() => setProjectNote({ projectId: selectedChat.projectId!, chatSessionId, content, messageId: String(message.messageId ?? message.id ?? '') || undefined })}>{t('Remember in project')}</Button></BackendAction>}
                <Text className="chat-message-time" aria-label={t("Message date and time {arg0}", { arg0: messageTime })}>{messageTime}</Text>
                {!mobileSurface && <Group gap={2} wrap="nowrap">
                  <IconAction className="chat-message-action" label={t("Copy message")} tooltipLabel={content ? t("Copy message") : t("No message text to copy")} size="sm" variant="subtle" color="gray" disabled={!content} onClick={() => void copyMessage(content)}><IconCopy size={14} /></IconAction>
                  {messageId && deletableIds.has(messageId) && <BackendAction><IconAction className="chat-message-action chat-message-action--danger" label={t("Delete question and answer")} size="sm" variant="subtle" color="red" disabled={agentWorking || compressing || deleteMessagePair.isPending} onClick={() => void confirmDeleteMessagePair(messageId)}><IconTrash size={14} /></IconAction></BackendAction>}
                </Group>}
              </Group>
            </Paper>
            </div>
            {user && <UserAvatar color="gray" label={t("You")} />}
          </Group>;
        })}
        {showActivity && <Group className="chat-message-row chat-message-row--assistant" align="flex-end" wrap="nowrap" justify="flex-start">
          <AgentAvatar agent={selectedAgent} color="accent" />
          <Paper className="chat-message-bubble chat-message-bubble--assistant chat-activity-bubble">
            <ChatActivityIndicator toolName={activityToolName} />
          </Paper>
        </Group>}
        </Stack>
        </ScrollArea>
        {showScrollToBottom && (
          <div className="chat-scroll-to-bottom">
            <IconAction label={t("Scroll to bottom")} color="accent" radius="xl" size="xl" onClick={scrollToBottom}><IconArrowDown size={20} /></IconAction>
          </div>
        )}
      </div>
      <Stack gap="xs" p="md" className="chat-composer">
        {(unconfirmedMessages[chatKey] ?? []).map((entry) => <Alert key={entry.clientId} color="orange" title={t("Previous input retained")} withCloseButton onClose={() => setUnconfirmedMessages((current) => ({ ...current, [chatKey]: (current[chatKey] ?? []).filter((item) => item.clientId !== entry.clientId) }))}>
          <Text size="sm">{t("Check the refreshed conversation before sending again. Your previous input is retained below.")}</Text>
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{entry.requestText}</Text>
          {!!entry.attachments.length && <Text size="xs">{entry.attachments.map((item) => item.fileName).join(', ')}</Text>}
          <Button size="xs" variant="subtle" disabled={Boolean(draft || attachments.length)} onClick={() => { setDraft(entry.requestText); setAttachments(entry.attachments); }}>{t("Restore previous input")}</Button>
        </Alert>)}
        {messagesQuery.error && <Text size="xs" c="red">{t("Conversation refresh failed:")} {errorOf(messagesQuery.error).message}</Text>}
        {!!attachments.length && <Group>{attachments.map((item) => <Badge key={item.attachmentId} variant="light" rightSection={<IconX aria-label={t("Remove {arg0}", { arg0: item.fileName })} aria-disabled={compressing} size={12} onClick={compressing ? undefined : () => setAttachments((current) => current.filter((attachment) => attachment.attachmentId !== item.attachmentId))} />} leftSection={item.kind.toLowerCase() === 'image' ? <IconPhoto size={13} /> : <IconPaperclip size={13} />}>{item.fileName}</Badge>)}</Group>}
        <Group align="flex-end" wrap="nowrap">
          {mobileSurface ? <IconAction className="mobile-chat-actions-trigger" label={t("Chat actions")} data-testid="mobile-chat-actions-trigger" disabled={compressing} size={46} radius="xl" variant="subtle" onClick={openMobileChatActions}><IconPlus size={25} /></IconAction> : <>
            <IconAction label={t("Attach files")} disabled={compressing} size="lg" variant="subtle" onClick={() => void selectFiles()}><IconPaperclip /></IconAction>
            <Menu width={360} onClose={() => setDesktopSkillSearch('')}><Menu.Target><IconAction label={t("Insert skill")} disabled={compressing} size="lg" variant="subtle"><IconSparkles /></IconAction></Menu.Target><Menu.Dropdown><DesktopInvocationMenuList searchLabel={t("Search skills")} search={desktopSkillSearch} onSearchChange={setDesktopSkillSearch} scrollable={skillMenuIsLong}>{filteredSkills.map((skill) => {
              const name = String(skill.name ?? '');
              const description = skillDescriptionPreview(skill.description);
              return <Menu.Item key={name} onClick={() => insertSkillInvocation(name)}><Stack gap={2}><Text size="sm" fw={650}>{name}</Text>{description && <Text size="xs" c="dimmed" style={{ whiteSpace: 'normal' }}>{description}</Text>}</Stack></Menu.Item>;
            })}{skillsError ? <Menu.Item disabled>{t("Skills could not be loaded:")} {skillsError}</Menu.Item> : !skills.length ? <Menu.Item disabled>{agentId ? t("No skills are compatible with this agent") : t("Select an agent first")}</Menu.Item> : !filteredSkills.length && <Menu.Item disabled>{t("No skills match this search")}</Menu.Item>}</DesktopInvocationMenuList></Menu.Dropdown></Menu>
            <Menu width={360} onClose={() => setDesktopWorkflowSearch('')}><Menu.Target><IconAction label={t("Insert workflow")} disabled={compressing} size="lg" variant="subtle"><IconHierarchy3 /></IconAction></Menu.Target><Menu.Dropdown><DesktopInvocationMenuList searchLabel={t("Search workflows")} search={desktopWorkflowSearch} onSearchChange={setDesktopWorkflowSearch} scrollable={workflowMenuIsLong}>{filteredWorkflows.map((workflow) => {
              const shortName = String(workflow.shortName ?? workflow.ShortName ?? '');
              const name = String(workflow.name ?? workflow.Name ?? shortName);
              const description = skillDescriptionPreview(workflow.description ?? workflow.Description);
              return <Menu.Item key={shortName} onClick={() => insertWorkflowInvocation(`/workflow ${shortName}`)}><Stack gap={2}><Text size="sm" fw={650}>{name}</Text><Text size="xs" c="dimmed">/{shortName}</Text>{description && <Text size="xs" c="dimmed" style={{ whiteSpace: 'normal' }}>{description}</Text>}</Stack></Menu.Item>;
            })}{workflowsError ? <Menu.Item disabled>{t("Workflows could not be loaded:")} {workflowsError}</Menu.Item> : !workflows.length ? <Menu.Item disabled>{agentId ? t("No workflows are compatible with this agent") : t("Select an agent first")}</Menu.Item> : !filteredWorkflows.length && <Menu.Item disabled>{t("No workflows match this search")}</Menu.Item>}</DesktopInvocationMenuList></Menu.Dropdown></Menu>
          </>}
          <Textarea classNames={{ input: 'chat-composer__input' }} autosize minRows={1} maxRows={5} style={{ flex: 1 }} placeholder={compressing ? t("Compressing chat history…") : blocked ? t("Usage limit reached") : t("Message your agent…")} value={draft} disabled={inputLocked} onChange={(event) => setDraft(event.currentTarget.value)} onPaste={(event) => { if (compressing) return; const files = Array.from(event.clipboardData.files); if (files.length) { event.preventDefault(); void addFiles(files); } }} onKeyDown={(event) => {
            // WebKit can report the IME's final Enter with isComposing already cleared.
            if (inputLocked || event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return;
            const modified = event.metaKey || event.ctrlKey;
            if (mobileSurface ? !modified : !modified && (event.shiftKey || event.altKey)) return;
            event.preventDefault();
            if (modified && !mobileSurface) {
              const input = event.currentTarget;
              input.setRangeText('\n', input.selectionStart, input.selectionEnd, 'end');
              setDraft(input.value);
            } else if (!event.repeat) submit();
          }} />
          <BackendAction><IconAction label={t("Send")} size={46} radius="xl" loading={send.isPending} disabled={inputLocked || (!draft.trim() && !attachments.length)} onClick={submit}><IconSend size={16} /></IconAction></BackendAction>
        </Group>
      </Stack>
    </Paper>
    </>}
    </div></div>
    {mobileSurface && <Drawer
      opened={mobileChatActionsOpened}
      onClose={closeMobileChatActions}
      position="bottom"
      size="min(78dvh, 620px)"
      title={mobileChatActionsPage === 'root' ? t("Chat actions") : mobileChatActionsPage === 'skills' ? t("Insert skill") : t("Insert workflow")}
      classNames={{ content: 'mobile-chat-actions-sheet', body: 'mobile-chat-actions-sheet__body', get title() { return t("mobile-chat-actions-sheet__title"); } }}
      closeButtonProps={{ 'aria-label': t("Close chat actions") }}
    >
      {mobileChatActionsPage === 'root' ? <Stack gap={4} className="mobile-chat-actions-root">
        <UnstyledButton className="mobile-chat-action-item" disabled={compressing} onClick={() => { closeMobileChatActions(); void selectFiles(); }}>
          <Group wrap="nowrap"><span className="mobile-chat-action-item__icon"><IconPaperclip size={24} /></span><Stack gap={1} flex={1}><Text fw={700}>{t("Attach files")}</Text><Text size="sm" c="dimmed">{t("Upload documents or images")}</Text></Stack></Group>
        </UnstyledButton>
        <UnstyledButton className="mobile-chat-action-item" disabled={compressing} onClick={() => setMobileChatActionsPage('skills')}>
          <Group wrap="nowrap"><span className="mobile-chat-action-item__icon"><IconSparkles size={24} /></span><Stack gap={1} flex={1}><Text fw={700}>{t("Insert skill")}</Text><Text size="sm" c="dimmed">{skills.length}  {t("available")}</Text></Stack><IconChevronRight size={22} /></Group>
        </UnstyledButton>
        <UnstyledButton className="mobile-chat-action-item" disabled={compressing} onClick={() => setMobileChatActionsPage('workflows')}>
          <Group wrap="nowrap"><span className="mobile-chat-action-item__icon"><IconHierarchy3 size={24} /></span><Stack gap={1} flex={1}><Text fw={700}>{t("Insert workflow")}</Text><Text size="sm" c="dimmed">{workflows.length}  {t("available")}</Text></Stack><IconChevronRight size={22} /></Group>
        </UnstyledButton>
      </Stack> : <Stack gap="sm" className="mobile-chat-invocations">
        <UnstyledButton className="mobile-chat-actions-back" onClick={() => setMobileChatActionsPage('root')}><Group gap="xs"><IconArrowLeft size={21} /><Text fw={650}>{t("Chat actions")}</Text></Group></UnstyledButton>
        {mobileChatActionsPage === 'skills' && skillMenuIsLong && <TextInput className="mobile-chat-invocation-search" aria-label={t("Search skills")} placeholder={t("Search skills")} leftSection={<IconSearch size={18} />} value={mobileSkillSearch} onChange={(event) => setMobileSkillSearch(event.currentTarget.value)} />}
        {mobileChatActionsPage === 'workflows' && workflowMenuIsLong && <TextInput className="mobile-chat-invocation-search" aria-label={t("Search workflows")} placeholder={t("Search workflows")} leftSection={<IconSearch size={18} />} value={mobileWorkflowSearch} onChange={(event) => setMobileWorkflowSearch(event.currentTarget.value)} />}
        <div className="mobile-chat-invocation-list">
        {mobileChatActionsPage === 'skills' ? <>
          {filteredMobileSkills.map((skill) => {
            const name = String(skill.name ?? '');
            const description = skillDescriptionPreview(skill.description);
            return <UnstyledButton key={name} className="mobile-chat-invocation-item" onClick={() => { insertSkillInvocation(name); closeMobileChatActions(); }}><Group wrap="nowrap" justify="space-between"><Stack gap={2} className="mobile-chat-invocation-item__copy"><Text fw={700}>{name}</Text>{description && <Text size="sm" c="dimmed" lineClamp={2}>{description}</Text>}</Stack><IconPlus size={24} /></Group></UnstyledButton>;
          })}
          {skillsError ? <Alert color="red">{t("Skills could not be loaded:")} {skillsError}</Alert> : !skills.length ? <Text c="dimmed">{agentId ? t("No skills are compatible with this agent.") : t("Select an agent first.")}</Text> : !filteredMobileSkills.length && <Text c="dimmed">{t("No skills match this search.")}</Text>}
        </> : <>
          {filteredMobileWorkflows.map((workflow) => {
            const shortName = String(workflow.shortName ?? workflow.ShortName ?? '');
            const name = String(workflow.name ?? workflow.Name ?? shortName);
            const description = skillDescriptionPreview(workflow.description ?? workflow.Description);
            return <UnstyledButton key={shortName} className="mobile-chat-invocation-item" onClick={() => { insertWorkflowInvocation(`/workflow ${shortName}`); closeMobileChatActions(); }}><Group wrap="nowrap" justify="space-between"><Stack gap={2} className="mobile-chat-invocation-item__copy"><Text fw={700}>{name}</Text><Text size="xs" c="dimmed">/{shortName}</Text>{description && <Text size="sm" c="dimmed" lineClamp={2}>{description}</Text>}</Stack><IconPlus size={24} /></Group></UnstyledButton>;
          })}
          {workflowsError ? <Alert color="red">{t("Workflows could not be loaded:")} {workflowsError}</Alert> : !workflows.length ? <Text c="dimmed">{agentId ? t("No workflows are compatible with this agent.") : t("Select an agent first.")}</Text> : !filteredMobileWorkflows.length && <Text c="dimmed">{t("No workflows match this search.")}</Text>}
        </>}
        </div>
      </Stack>}
    </Drawer>}
    <Modal opened={memoryOpened} onClose={memoryModal.close} title={t("Agent memory")} size="xl" closeOnEscape={!memorySaving}><Stack pos="relative"><LoadingOverlay visible={memoryLoading} overlayProps={{ blur: 2 }} /><Text c="dimmed" size="sm">{t("Persistent context the agent may use in future conversations.")}</Text><MarkdownEditor enableVisualMode value={memory} onChange={setMemory} mode={memoryMode} onModeChange={setMemoryMode} height="clamp(360px, 52vh, 520px)" editorLabel={t("Agent memory Markdown editor")} previewLabel={t("Agent memory Markdown preview")} /><BackendAction><Button loading={memorySaving} disabled={memoryLoading || !memoryAgentId} onClick={() => void saveMemory()}>{t("Save memory")}</Button></BackendAction></Stack></Modal>
  </div>;
}
