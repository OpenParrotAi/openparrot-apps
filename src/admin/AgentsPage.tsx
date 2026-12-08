import { numberInputProps } from '../localization/format';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { isExternalTool } from './ToolsPage';
import { useDraftHydration } from '../lib/useDraftHydration';
import { BackendAction } from '../components/BackendAction';
import { Alert, Badge, Button, Card, Grid, Group, Loader, NumberInput, SegmentedControl, Select, SimpleGrid, Stack, Switch, Tabs, TagsInput, Text, Textarea, TextInput, Tooltip } from '@mantine/core';
import { notifications } from '../lib/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconAlertCircle, IconPhoto, IconPlus, IconRefresh, IconTrash } from '@tabler/icons-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AgentAvatar } from '../components/AgentAvatar';
import { useConfirmation } from '../components/ConfirmationProvider';
import { MarkdownEditor, type MarkdownEditorMode } from '../components/MarkdownEditor';
import { api } from '../lib/ipc';
import { invalidateAgentDependentQueries, queryKeys } from '../lib/query';
import { asList, asRecord, errorOf, type Agent, type AgentKind, type JsonRecord, type ProviderSettingsRecord, type RiskLevel, type Skill, type TelegramChannelRecord, type ToolRecord } from '../types';
import { AdminPageHeader } from './AdminPage';
import { AgentAvatarDialog } from './AgentAvatarDialog';
import { AgentEmailRouting } from './AgentEmailRouting';
import { AgentNetworkDiagram } from './AgentNetworkDiagram';
import { configuredProviders, enabledModelsFor, reconcileProviderModel, type ProviderModelWarning } from './agentProviderSelection';
import { providerDisplayName } from '../lib/providers';
import { IconAction } from '../components/IconAction';

interface AgentDraft {
  displayName: string; description: string; provider: string; model: string; secondaryProvider: string; secondaryModel: string; kind: AgentKind;
  avatarUpdatedAt: string | null; toolAllowlist: string[]; skillAllowlist: string[]; delegationAllowlist: string[];
  maxToolIterations: number | null; riskLevel: RiskLevel | null;
}

const riskLevels: RiskLevel[] = ['low', 'medium', 'high', 'critical'];
const delegationTools = ['agent_delegate', 'agent_delegation_status', 'agent_delegation_plan', 'agent_delegation_plan_append', 'agent_delegation_plan_status'];
const text = (row: JsonRecord, ...keys: string[]) => String(keys.map((key) => row[key]).find((value) => typeof value === 'string') ?? '');
const array = (row: JsonRecord, ...keys: string[]) => keys.map((key) => row[key]).find(Array.isArray) as string[] | undefined ?? [];
const optionalDate = (row: JsonRecord, ...keys: string[]) => text(row, ...keys) || null;
const normalizedList = (values: string[]) => [...new Set(values.map((value) => value.trim()).filter(Boolean))];
const normalizeComparison = (value: string) => value.trim().toLowerCase();
const expandRisk = (level: RiskLevel) => riskLevels.slice(0, riskLevels.indexOf(level) + 1);
const collapseRisk = (levels: string[]) => [...riskLevels].reverse().find((level) => levels.map((item) => item.toLowerCase()).includes(level)) ?? null;
const riskCovers = (selected: RiskLevel | null, required: RiskLevel) => selected != null && riskLevels.indexOf(selected) >= riskLevels.indexOf(required);

function normalizeAgent(value: unknown): Agent {
  const row = asRecord(value);
  return {
    ...row, agentId: text(row, 'agentId', 'AgentId', 'id', 'Id'), displayName: text(row, 'displayName', 'DisplayName', 'name', 'Name'),
    description: text(row, 'description', 'Description'), provider: text(row, 'provider', 'Provider'), model: text(row, 'model', 'Model'),
    secondaryProvider: text(row, 'secondaryProvider', 'SecondaryProvider') || null, secondaryModel: text(row, 'secondaryModel', 'SecondaryModel') || null,
    kind: (text(row, 'kind', 'Kind') || 'UserAgent') as AgentKind,
    avatarUpdatedAt: optionalDate(row, 'avatarUpdatedAt', 'AvatarUpdatedAt'), toolAllowlist: array(row, 'toolAllowlist', 'ToolAllowlist'),
    skillAllowlist: array(row, 'skillAllowlist', 'SkillAllowlist'), delegationAllowlist: array(row, 'delegationAllowlist', 'DelegationAllowlist'),
    allowedToolRiskLevels: array(row, 'allowedToolRiskLevels', 'AllowedToolRiskLevels'),
    maxToolIterations: typeof (row.maxToolIterations ?? row.MaxToolIterations) === 'number' ? Number(row.maxToolIterations ?? row.MaxToolIterations) : null,
  };
}
function normalizeProvider(value: unknown): ProviderSettingsRecord {
  const row = asRecord(value);
  return { ...row, provider: text(row, 'provider', 'Provider'), hasApiKey: Boolean(row.hasApiKey ?? row.HasApiKey), availableModels: array(row, 'availableModels', 'AvailableModels'), enabledModels: array(row, 'enabledModels', 'EnabledModels'), baseUrl: text(row, 'baseUrl', 'BaseUrl') || null, updatedAt: optionalDate(row, 'updatedAt', 'UpdatedAt') };
}
function normalizeTool(value: unknown): ToolRecord {
  const row = asRecord(value); const definition = asRecord(row.definition ?? row.Definition);
  return { ...row, name: text(row, 'name', 'Name'), definition: { ...definition, riskLevel: text(definition, 'riskLevel', 'RiskLevel').toLowerCase() || null } };
}
function normalizeSkill(value: unknown): Skill {
  const row = asRecord(value);
  return { ...row, name: text(row, 'name', 'Name'), agentAllowance: text(row, 'agentAllowance', 'AgentAllowance') as Skill['agentAllowance'] };
}
function normalizeTelegram(value: unknown): TelegramChannelRecord {
  const row = asRecord(value);
  return { ...row, channelId: text(row, 'channelId', 'ChannelId'), displayName: text(row, 'displayName', 'DisplayName'), enabled: Boolean(row.enabled ?? row.Enabled), pollingEnabled: Boolean(row.pollingEnabled ?? row.PollingEnabled), allowedUsers: (row.allowedUsers ?? row.AllowedUsers) as TelegramChannelRecord['allowedUsers'] };
}
function listFrom<T>(value: unknown, normalizer: (item: unknown) => T, ...keys: string[]) { return asList<unknown>(value, ...keys).map(normalizer); }
function emptyDraft(): AgentDraft { return { displayName: '', description: '', provider: '', model: '', secondaryProvider: '', secondaryModel: '', kind: 'UserAgent', avatarUpdatedAt: null, toolAllowlist: [], skillAllowlist: [], delegationAllowlist: [], maxToolIterations: 4, riskLevel: null }; }
function draftOf(agent: Agent): AgentDraft { return { displayName: agent.displayName ?? agent.name ?? '', description: agent.description ?? '', provider: agent.provider ?? '', model: agent.model ?? '', secondaryProvider: agent.secondaryProvider ?? '', secondaryModel: agent.secondaryModel ?? '', kind: agent.kind ?? 'UserAgent', avatarUpdatedAt: agent.avatarUpdatedAt ?? null, toolAllowlist: agent.toolAllowlist ?? [], skillAllowlist: agent.skillAllowlist ?? [], delegationAllowlist: agent.delegationAllowlist ?? [], maxToolIterations: agent.maxToolIterations ?? 4, riskLevel: collapseRisk(agent.allowedToolRiskLevels ?? []) }; }
function slug(value: string) { return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
function isPattern(value: string) { return value.includes('*'); }
function matchesPattern(name: string, pattern: string) { const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*'); return new RegExp(`^${escaped}$`, 'i').test(name); }
function fileBase64(file: File) { return new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onerror = () => reject(new Error(t("The avatar image could not be read."))); reader.onload = () => resolve(String(reader.result).split(',')[1] ?? ''); reader.readAsDataURL(file); }); }

export function AgentsPage() {
  useLocalization();
  const navigate = useNavigate();
  const query = useQuery({ queryKey: queryKeys.adminAgents, queryFn: api.adminListAgents });
  const agents = useMemo(() => listFrom(query.data, normalizeAgent, 'agents', 'Agents', 'items', 'Items'), [query.data]);
  return <Stack gap="lg"><AdminPageHeader title={t("Agents")} action={<Group><IconAction label={t("Refresh agents")} variant="light" loading={query.isFetching} onClick={() => void query.refetch()}><IconRefresh size={17}/></IconAction><IconAction label={t("New agent")} onClick={() => navigate('/agents/new')}><IconPlus size={17}/></IconAction></Group>}/>
    {query.isLoading && <Group justify="center" py="xl"><Loader/></Group>}
    {query.isError && <Alert color="red" icon={<IconAlertCircle size={18}/>} title={t("Couldn’t load agents")}>{errorOf(query.error).message}</Alert>}
    {!query.isLoading && !query.isError && <Card className="glass-panel agent-network-card"><Stack><Text fw={700} size="lg">{t("Agent network")}</Text><AgentNetworkDiagram agents={agents}/></Stack></Card>}
  </Stack>;
}

export function AgentDetailPage() {
  useLocalization();
  const { agentId } = useParams();
  const isNew = !agentId;
  const resolvedId = agentId ?? '';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const confirmDelete = useConfirmation();
  const [params, setParams] = useSearchParams();
  const activeTab = params.get('tab') === 'instructions' ? 'instructions' : 'overview';
  const [draft, setDraft] = useState<AgentDraft>(emptyDraft);
  const [markdown, setMarkdown] = useState('');
  const [createdAgentId, setCreatedAgentId] = useState<string | null>(null);
  const [markdownMode, setMarkdownMode] = useState<MarkdownEditorMode>('visual');
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [telegramChannelId, setTelegramChannelId] = useState<string | null>(null);
  const [telegramEnabled, setTelegramEnabled] = useState(true);
  const [providerModelWarning, setProviderModelWarning] = useState<ProviderModelWarning | null>(null);
  const [secondaryProviderModelWarning, setSecondaryProviderModelWarning] = useState<ProviderModelWarning | null>(null);
  const [hydratedEditorKey, setHydratedEditorKey] = useState('');

  const agentQuery = useQuery({ queryKey: ['admin', 'agent', resolvedId], queryFn: () => api.adminGetAgent(resolvedId), enabled: !isNew });
  const markdownQuery = useQuery({ queryKey: ['admin', 'agent-md', resolvedId], queryFn: () => api.adminGetAgentMarkdown(resolvedId), enabled: !isNew });
  const agentsQuery = useQuery({ queryKey: queryKeys.adminAgents, queryFn: api.adminListAgents });
  const providersQuery = useQuery({ queryKey: ['admin', 'providers'], queryFn: api.adminListProviders });
  const toolsQuery = useQuery({ queryKey: ['admin', 'tools'], queryFn: api.adminListTools });
  const skillsQuery = useQuery({ queryKey: ['admin', 'skills'], queryFn: api.listSkills });
  const telegramQuery = useQuery({ queryKey: ['admin', 'telegram-channels'], queryFn: api.adminListTelegramChannels, enabled: !isNew });
  const bindingQuery = useQuery({ queryKey: ['admin', 'telegram-binding', resolvedId], enabled: !isNew, queryFn: async () => {
    try { return await api.adminGetAgentTelegramBinding(resolvedId); } catch (error) { if (errorOf(error).status === 404) return null; throw error; }
  } });

  const agents = useMemo(() => listFrom(agentsQuery.data, normalizeAgent, 'agents', 'Agents', 'items', 'Items'), [agentsQuery.data]);
  const providers = useMemo(() => (Array.isArray(providersQuery.data) ? providersQuery.data : []).map(normalizeProvider), [providersQuery.data]);
  const tools = useMemo(() => (Array.isArray(toolsQuery.data) ? toolsQuery.data : []).map(normalizeTool).filter((tool) => !isExternalTool(tool)), [toolsQuery.data]);
  const skills = useMemo(() => listFrom(skillsQuery.data, normalizeSkill, 'skills', 'Skills', 'items', 'Items'), [skillsQuery.data]);
  const telegramChannels = useMemo(() => (Array.isArray(telegramQuery.data) ? telegramQuery.data : []).map(normalizeTelegram), [telegramQuery.data]);

  const editorKey = isNew ? 'new' : resolvedId;
  useEffect(() => {
    if (hydratedEditorKey === editorKey || !providersQuery.isSuccess || (!isNew && !agentQuery.isSuccess)) return;
    if (isNew) {
      setDraft(emptyDraft());
      setProviderModelWarning(null);
      setSecondaryProviderModelWarning(null);
    } else {
      const nextDraft = draftOf(normalizeAgent(agentQuery.data));
      const selection = reconcileProviderModel(nextDraft.provider, nextDraft.model, providers);
      const secondarySelection = reconcileProviderModel(nextDraft.secondaryProvider, nextDraft.secondaryModel, providers);
      setDraft({ ...nextDraft, provider: selection.provider, model: selection.model, secondaryProvider: secondarySelection.provider, secondaryModel: secondarySelection.model });
      setProviderModelWarning(selection.warning);
      setSecondaryProviderModelWarning(secondarySelection.warning);
    }
    setHydratedEditorKey(editorKey);
  }, [agentQuery.data, agentQuery.isSuccess, editorKey, hydratedEditorKey, isNew, providers, providersQuery.isSuccess]);
  useDraftHydration(editorKey, markdownQuery.isSuccess, () => { if (markdownQuery.data) setMarkdown(text(asRecord(markdownQuery.data), 'markdown', 'Markdown')); }, [markdown]);
  useDraftHydration(editorKey, bindingQuery.isSuccess, () => {
    const binding = bindingQuery.data ? asRecord(bindingQuery.data) : null;
    setTelegramChannelId(binding ? text(binding, 'channelId', 'ChannelId') || null : null);
    setTelegramEnabled(binding ? Boolean(binding.enabled ?? binding.Enabled) : true);
  }, [telegramChannelId, telegramEnabled]);
  const generatedId = isNew ? slug(draft.displayName) : resolvedId;
  const selectableProviders = configuredProviders(providers);
  const providerOptions = selectableProviders.map((provider) => ({ value: provider.provider, label: providerDisplayName(provider.provider) }));
  const selectedProvider = selectableProviders.find((provider) => normalizeComparison(provider.provider) === normalizeComparison(draft.provider));
  const modelValues = enabledModelsFor(selectedProvider);
  const selectedSecondaryProvider = selectableProviders.find((provider) => normalizeComparison(provider.provider) === normalizeComparison(draft.secondaryProvider));
  const secondaryModelValues = enabledModelsFor(selectedSecondaryProvider);
  const selectedEntries = normalizedList(draft.toolAllowlist);
  const patterns = selectedEntries.filter(isPattern);
  const toolNames = normalizedList([...tools.map((tool) => tool.name), 'settings_skill_read']);
  const visibleToolAllowlist = selectedEntries.filter((entry) => isPattern(entry) || toolNames.some((name) => normalizeComparison(name) === normalizeComparison(entry)));
  const dormantToolAllowlist = selectedEntries.filter((entry) => !visibleToolAllowlist.includes(entry));
  const coveredNames = new Set(toolNames.filter((name) => patterns.some((pattern) => matchesPattern(name, pattern))).map((name) => name.toLowerCase()));
  const availableToolNames = toolNames.filter((name) => !coveredNames.has(name.toLowerCase()) || selectedEntries.some((entry) => !isPattern(entry) && entry.toLowerCase() === name.toLowerCase()));
  const selectedTools = tools.filter((tool) => selectedEntries.some((entry) => matchesPattern(tool.name, entry)));
  const requiredRisk = [...selectedTools].map((tool) => String(tool.definition?.riskLevel ?? '').toLowerCase() as RiskLevel).filter((risk): risk is RiskLevel => riskLevels.includes(risk)).sort((a, b) => riskLevels.indexOf(b) - riskLevels.indexOf(a))[0] ?? null;
  const missingDelegationTools = delegationTools.filter((tool) => !selectedEntries.some((entry) => matchesPattern(tool, entry)));
  const approvedSkills = skills.filter((skill) => skill.agentAllowance === 'AllowanceRequired').map((skill) => skill.name ?? '').filter(Boolean);
  const visibleSkillAllowlist = skills.length ? draft.skillAllowlist.filter((name) => approvedSkills.some((skill) => normalizeComparison(skill) === normalizeComparison(name))) : draft.skillAllowlist;
  const duplicateId = isNew && Boolean(generatedId) && agents.some((agent) => normalizeComparison(agent.agentId) === normalizeComparison(generatedId));
  const duplicateName = Boolean(draft.displayName.trim()) && agents.some((agent) => agent.agentId !== resolvedId && normalizeComparison(agent.displayName ?? agent.name ?? '') === normalizeComparison(draft.displayName));
  const selfDelegation = draft.delegationAllowlist.some((id) => normalizeComparison(id) === normalizeComparison(generatedId));
  const duplicateProviderModelPair = Boolean(draft.secondaryProvider && draft.secondaryModel)
    && normalizeComparison(draft.secondaryProvider) === normalizeComparison(draft.provider)
    && normalizeComparison(draft.secondaryModel) === normalizeComparison(draft.model);
  const validation = {
    displayName: draft.displayName.trim() ? null : t("Name is required."), description: draft.description.trim() ? null : t("Description is required."),
    provider: providerOptions.some((option) => option.value === draft.provider) ? null : t("Provider is required."), model: modelValues.includes(draft.model) ? null : t("Model is required."),
    secondaryProvider: !draft.secondaryProvider || providerOptions.some((option) => option.value === draft.secondaryProvider) ? null : t("Secondary provider is unavailable."),
    secondaryModel: !draft.secondaryProvider ? null : secondaryModelValues.includes(draft.secondaryModel) ? null : t("Secondary model is required."),
    secondaryPair: duplicateProviderModelPair ? t("Secondary provider and model must differ from the primary pair.") : null,
    risk: draft.riskLevel ? null : t("Risk level is required."),
  };
  const riskTooLow = requiredRisk != null && !riskCovers(draft.riskLevel, requiredRisk);
  const invalid = Object.values(validation).some(Boolean) || !generatedId || duplicateId || duplicateName || selfDelegation || (draft.delegationAllowlist.length > 0 && missingDelegationTools.length > 0) || riskTooLow;
  const activeChannel = telegramChannels.find((channel) => channel.channelId === telegramChannelId);

  const saveAgent = useMutation({ mutationFn: async () => {
    if (invalid) throw new Error(validation.displayName ?? validation.description ?? validation.provider ?? validation.model ?? validation.secondaryProvider ?? validation.secondaryModel ?? validation.secondaryPair ?? validation.risk ?? (duplicateId ? t("An agent with a similar name already exists.") : duplicateName ? t("An agent with this name already exists.") : selfDelegation ? t("Self-delegation is not allowed.") : missingDelegationTools.length && draft.delegationAllowlist.length ? t("Delegation requires: {arg0}.", { arg0: missingDelegationTools.join(', ') }) : riskTooLow ? t("Selected tools require at least {arg0} risk.", { arg0: requiredRisk }) : t("Agent form is invalid.")));
    const body: JsonRecord = { displayName: draft.displayName.trim(), description: draft.description.trim(), provider: draft.provider, model: draft.model.trim(), secondaryProvider: draft.secondaryProvider || null, secondaryModel: draft.secondaryModel.trim() || null, kind: draft.kind, toolAllowlist: normalizedList(draft.toolAllowlist), skillAllowlist: normalizedList(visibleSkillAllowlist), delegationAllowlist: normalizedList(draft.delegationAllowlist), maxToolIterations: draft.maxToolIterations, allowedToolRiskLevels: draft.riskLevel ? expandRisk(draft.riskLevel) : null, previousAgentId: null };
    const saved = await (isNew && !createdAgentId ? api.adminCreateAgent(generatedId, body) : api.adminUpdateAgent(createdAgentId || resolvedId, body));
    const agent = normalizeAgent(saved);
    const savedAgentId = agent.agentId || createdAgentId || generatedId || resolvedId;
    if (isNew) setCreatedAgentId(savedAgentId);
    await api.adminSaveAgentMarkdown(savedAgentId, markdown);
    if (!isNew && telegramChannelId) await api.adminSaveAgentTelegramBinding(savedAgentId, telegramChannelId, telegramEnabled);
    return agent;
  }, onSuccess: async (agent) => { const savedAgentId = agent.agentId || createdAgentId || generatedId || resolvedId; await invalidateAgentDependentQueries(queryClient, savedAgentId); await queryClient.invalidateQueries({ queryKey: ['admin', 'agent-md', savedAgentId] }); if (!isNew) await queryClient.invalidateQueries({ queryKey: ['admin', 'telegram-binding', savedAgentId] }); notifications.show({ color: 'teal', message: t("Saved {arg0}.", { arg0: agent.displayName }) }); if (isNew) navigate(`/agents/${encodeURIComponent(savedAgentId)}`, { replace: true }); else await queryClient.invalidateQueries({ queryKey: ['admin', 'agent', resolvedId] }); }, onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  const deleteAgent = useMutation({ mutationFn: () => api.adminDeleteAgent(resolvedId), onSuccess: async () => { await invalidateAgentDependentQueries(queryClient, resolvedId); navigate('/agents'); }, onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  const uploadAvatar = useMutation({ mutationFn: async ({ file, crop }: { file: File; crop: { cropX: number; cropY: number; cropSize: number } }) => api.adminUploadAgentAvatar(resolvedId, file.name, await fileBase64(file), crop), onSuccess: async (saved) => { setAvatarOpen(false); setDraft((current) => ({ ...current, avatarUpdatedAt: normalizeAgent(saved).avatarUpdatedAt ?? new Date().toISOString() })); await queryClient.invalidateQueries({ queryKey: ['agent-avatar', resolvedId] }); notifications.show({ color: 'teal', get message() { return t("Agent avatar updated."); } }); }, onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  const deleteAvatar = useMutation({ mutationFn: () => api.adminDeleteAgentAvatar(resolvedId), onSuccess: async () => { setDraft((current) => ({ ...current, avatarUpdatedAt: null })); await queryClient.invalidateQueries({ queryKey: ['agent-avatar', resolvedId] }); }, onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  const removeTelegram = useMutation({ mutationFn: () => api.adminDeleteAgentTelegramBinding(resolvedId), onSuccess: async () => { setTelegramChannelId(null); setTelegramEnabled(true); await queryClient.invalidateQueries({ queryKey: ['admin', 'telegram-binding', resolvedId] }); notifications.show({ color: 'teal', get message() { return t("Telegram assignment removed."); } }); }, onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });

  if (providersQuery.isError && !providersQuery.data) return <Alert color="red" icon={<IconAlertCircle size={18}/>} title={t("Couldn’t load provider settings")}>{errorOf(providersQuery.error).message}</Alert>;
  if (!isNew && agentQuery.isError && !agentQuery.data) return <Alert color="red" icon={<IconAlertCircle size={18}/>} title={t("Couldn’t load agent")}>{errorOf(agentQuery.error).message}</Alert>;
  if (providersQuery.isLoading || (!isNew && agentQuery.isLoading) || hydratedEditorKey !== editorKey) return <Group justify="center" py="xl"><Loader/></Group>;
  const avatarAgent: Agent = { agentId: resolvedId || generatedId, displayName: draft.displayName || 'Agent', avatarUpdatedAt: draft.avatarUpdatedAt };
  return <Stack gap="lg">
    <AgentAvatarDialog opened={avatarOpen} title={t("Avatar for {arg0}", { arg0: draft.displayName || resolvedId || 'Agent' })} saving={uploadAvatar.isPending} onClose={() => setAvatarOpen(false)} onSave={(file, crop) => uploadAvatar.mutate({ file, crop })}/>
    <AdminPageHeader title={isNew ? t("Create Agent") : draft.displayName || resolvedId} action={<Group><Button component={Link} to="/agents" variant="subtle">{t("Back to agents")}</Button><BackendAction><Button loading={saveAgent.isPending} disabled={removeTelegram.isPending} onClick={() => saveAgent.mutate()}>{t("Save agent")}</Button></BackendAction>{!isNew && <BackendAction><Button color="red" variant="light" loading={deleteAgent.isPending} onClick={async () => { if (await confirmDelete({ get title() { return t("Delete agent?"); }, message: t("Permanently delete agent “{arg0}”? This cannot be undone.", { arg0: draft.displayName || resolvedId }) })) deleteAgent.mutate(); }}>{t("Delete")}</Button></BackendAction>}</Group>}/>
    <Tabs value={activeTab} onChange={(value) => { setParams(value === 'instructions' ? { tab: 'instructions' } : {}, { replace: true }); if (value === 'instructions') setMarkdownMode('visual'); }} keepMounted={false}>
      <Tabs.List><Tabs.Tab value="overview">{t("Overview")}</Tabs.Tab><Tabs.Tab value="instructions">{t("Instructions")}</Tabs.Tab></Tabs.List>
      <Tabs.Panel value="overview" pt="lg"><div className="agent-detail-grid">
        <Card className="glass-panel agent-editor-card"><Stack>
          <TextInput label={t("Name")} value={draft.displayName} error={validation.displayName} onChange={(event) => setDraft({ ...draft, displayName: event.currentTarget.value })}/>
          {duplicateId && <Alert color="red">{t("An agent with a similar name already exists.")}</Alert>}{duplicateName && <Alert color="red">{t("An agent with this name already exists.")}</Alert>}
          <Textarea label={t("Description")} minRows={3} value={draft.description} error={validation.description} onChange={(event) => setDraft({ ...draft, description: event.currentTarget.value })}/>
          <Stack gap={6}><Text size="sm" fw={500}>{t("Agent kind")}</Text><SegmentedControl fullWidth data={[{ value: 'UserAgent', get label() { return t("User Agent"); } }, { value: 'BackofficeAgent', get label() { return t("Backoffice Agent"); } }]} value={draft.kind} onChange={(value) => setDraft({ ...draft, kind: value as AgentKind })}/></Stack>
          <SimpleGrid cols={{ base: 1, md: 2 }}><Select label={t("Provider")} description={t("Credentials and enabled models come from Settings.")} placeholder={providerOptions.length ? t("Select a configured provider") : t("No providers configured")} data={providerOptions} value={draft.provider || null} error={validation.provider} allowDeselect={false} nothingFoundMessage={t("No configured providers")} onChange={(value) => { setDraft({ ...draft, provider: value ?? '', model: '' }); setProviderModelWarning(null); }}/><Select label={t("Model")} description={t("Only models enabled for this provider are available.")} placeholder={!draft.provider ? t("Select a provider first") : modelValues.length ? t("Select an enabled model") : t("No models enabled")} searchable disabled={!draft.provider || modelValues.length === 0} data={modelValues} value={draft.model || null} error={validation.model} nothingFoundMessage={t("No enabled models")} onChange={(value) => { setDraft({ ...draft, model: value ?? '' }); setProviderModelWarning(null); }}/></SimpleGrid>
          {providerModelWarning?.kind === 'unconfigured-provider' && <Alert color="yellow" icon={<IconAlertCircle size={16}/>} title={t("Stored provider is no longer configured")}>{t("The saved provider “")}{providerDisplayName(providerModelWarning.storedProvider)}”{providerModelWarning.storedModel ? <>  {t("and model “")}{providerModelWarning.storedModel}”</> : null}  {t("cannot be selected. Choose a configured provider and enabled model before saving.")}</Alert>}
          {providerModelWarning?.kind === 'unavailable-model' && <Alert color="yellow" icon={<IconAlertCircle size={16}/>} title={t("Stored model is no longer enabled")}>{t("The saved model “")}{providerModelWarning.storedModel || t("(empty)")}{t("” is not enabled for provider “")}{providerDisplayName(draft.provider || providerModelWarning.storedProvider)}{t("”. Choose an enabled model before saving.")}</Alert>}
          <Stack gap={6}><Text size="sm" fw={500}>{t("Secondary LLM fallback")}</Text><Text size="xs" c="dimmed">{t("Optional. Availability failures retry this provider and model once for the current turn.")}</Text>
            <SimpleGrid cols={{ base: 1, md: 2 }}><Select label={t("Secondary provider")} clearable description={t("Leave empty to fail normally when the primary is unavailable.")} placeholder={t("No secondary provider")} data={providerOptions} value={draft.secondaryProvider || null} error={validation.secondaryProvider} nothingFoundMessage={t("No configured providers")} onChange={(value) => { setDraft({ ...draft, secondaryProvider: value ?? '', secondaryModel: '' }); setSecondaryProviderModelWarning(null); }}/><Select label={t("Secondary model")} description={t("Only models enabled for the secondary provider are available.")} placeholder={!draft.secondaryProvider ? t("Select a secondary provider first") : secondaryModelValues.length ? t("Select an enabled model") : t("No models enabled")} searchable disabled={!draft.secondaryProvider || secondaryModelValues.length === 0} data={secondaryModelValues} value={draft.secondaryModel || null} error={validation.secondaryModel ?? validation.secondaryPair} nothingFoundMessage={t("No enabled models")} onChange={(value) => { setDraft({ ...draft, secondaryModel: value ?? '' }); setSecondaryProviderModelWarning(null); }}/></SimpleGrid>
          </Stack>
          {secondaryProviderModelWarning?.kind === 'unconfigured-provider' && <Alert color="yellow" icon={<IconAlertCircle size={16}/>} title={t("Stored secondary provider is no longer configured")}>{t("The saved secondary provider “")}{providerDisplayName(secondaryProviderModelWarning.storedProvider)}”{secondaryProviderModelWarning.storedModel ? <>  {t("and model “")}{secondaryProviderModelWarning.storedModel}”</> : null}  {t("cannot be selected. Choose a configured fallback or leave it empty before saving.")}</Alert>}
          {secondaryProviderModelWarning?.kind === 'unavailable-model' && <Alert color="yellow" icon={<IconAlertCircle size={16}/>} title={t("Stored secondary model is no longer enabled")}>{t("The saved secondary model “")}{secondaryProviderModelWarning.storedModel || t("(empty)")}{t("” is not enabled for provider “")}{providerDisplayName(draft.secondaryProvider || secondaryProviderModelWarning.storedProvider)}{t("”. Choose an enabled fallback model or clear the fallback.")}</Alert>}
          {providerOptions.length === 0 && <Alert color="yellow" icon={<IconAlertCircle size={16}/>} title={t("No providers configured")}>{t("Configure a provider in Settings before saving this agent.")}</Alert>}
          {draft.provider && modelValues.length === 0 && <Alert color="yellow" icon={<IconAlertCircle size={16}/>} title={t("No models enabled")}>{t("Enable at least one model for")} {providerDisplayName(draft.provider)}  {t("in Settings before saving this agent.")}</Alert>}
          <Grid><Grid.Col span={{ base: 12, lg: 6 }}><TagsInput label={t("Tool allowlist")} value={visibleToolAllowlist} data={availableToolNames} clearable splitChars={[',', ' ']} onChange={(value) => setDraft({ ...draft, toolAllowlist: [...dormantToolAllowlist, ...value] })}/></Grid.Col><Grid.Col span={{ base: 12, lg: 6 }}><TagsInput label={t("Skill approvals")} value={visibleSkillAllowlist} data={approvedSkills} clearable splitChars={[',', ' ']} onChange={(value) => setDraft({ ...draft, skillAllowlist: value })}/></Grid.Col>
            <Grid.Col span={12}><Group gap="xs"><Text size="sm" c="dimmed">{t("Always-on tools")}</Text><Tooltip label={t("These tools are offered regardless of the allowlist.")}><Badge color="grape" variant="light">{t("user_question, settings_skill_read")}</Badge></Tooltip></Group></Grid.Col>
            {coveredNames.size > 0 && <Grid.Col span={12}><Alert color="blue" icon={<IconAlertCircle size={16}/>}>{coveredNames.size}  {t("tools are included through wildcard patterns (")}{patterns.join(', ')}{t(") and hidden from the picker.")}</Alert></Grid.Col>}
            <Grid.Col span={{ base: 12, lg: 6 }}><TagsInput label={t("Delegation allowlist")} value={draft.delegationAllowlist} data={agents.filter((agent) => agent.agentId !== generatedId).map((agent) => agent.agentId)} clearable splitChars={[',', ' ']} onChange={(value) => setDraft({ ...draft, delegationAllowlist: value })}/></Grid.Col>
            {selfDelegation && <Grid.Col span={12}><Alert color="red">{t("Self-delegation is not allowed.")}</Alert></Grid.Col>}
            {draft.delegationAllowlist.length > 0 && missingDelegationTools.length > 0 && <Grid.Col span={12}><Alert color="yellow" icon={<IconAlertCircle size={16}/>}><Group justify="space-between"><Text size="sm">{t("Delegation requires all agent delegation tools. Missing:")} {missingDelegationTools.join(', ')}.</Text><Button size="xs" variant="light" onClick={() => setDraft({ ...draft, toolAllowlist: normalizedList([...draft.toolAllowlist, ...missingDelegationTools]) })}>{t("Add missing tools")}</Button></Group></Alert></Grid.Col>}
            <Grid.Col span={{ base: 12, lg: 8 }}><Stack gap="xs"><Text size="sm" fw={500}>{t("Allowed risk level")}</Text><Group gap="xs">{riskLevels.map((risk) => <button type="button" key={risk} className={`risk-pill-button${draft.riskLevel === risk ? ' is-selected' : ''}`} onClick={() => setDraft({ ...draft, riskLevel: risk })}><span className="agent-risk-pill">{risk}</span></button>)}</Group>{validation.risk && <Text size="xs" c="red">{validation.risk}</Text>}{riskTooLow && <Alert color="yellow"><Group justify="space-between"><Text size="sm">{t("Selected tools require at least")} {requiredRisk}.</Text><Button size="xs" variant="light" onClick={() => setDraft({ ...draft, riskLevel: requiredRisk })}>{t("Use")} {requiredRisk}</Button></Group></Alert>}</Stack></Grid.Col>
            <Grid.Col span={{ base: 12, lg: 4 }}><NumberInput {...numberInputProps()} label={t("Max tool iterations")} min={1} value={draft.maxToolIterations ?? ''} onChange={(value) => setDraft({ ...draft, maxToolIterations: typeof value === 'number' ? value : null })}/></Grid.Col>
          </Grid>
        </Stack></Card>
        <Stack>
          <Card className="glass-panel agent-side-card"><Stack><Group justify="space-between" align="start"><div><Text fw={700}>{t("Avatar")}</Text><Text size="sm" c="dimmed">{t("Upload and fit a custom avatar image.")}</Text></div><AgentAvatar agent={avatarAgent} size={72}/></Group>{isNew && <Alert color="blue">{t("Save the agent before uploading a custom avatar.")}</Alert>}<Group><IconAction label={draft.avatarUpdatedAt ? t("Change avatar") : t("Upload avatar")} variant="light" disabled={isNew} onClick={() => setAvatarOpen(true)}><IconPhoto size={17}/></IconAction><BackendAction><IconAction label={t("Remove avatar")} color="red" variant="light" disabled={isNew || !draft.avatarUpdatedAt} loading={deleteAvatar.isPending} onClick={async () => { if (await confirmDelete({ get title() { return t("Remove avatar?"); }, message: t("Remove the avatar for {arg0}?", { arg0: draft.displayName || resolvedId }) })) deleteAvatar.mutate(); }}><IconTrash size={16}/></IconAction></BackendAction></Group></Stack></Card>
          <Card className="glass-panel agent-side-card"><Stack><Text fw={700}>{t("Telegram assignment")}</Text><Text size="sm" c="dimmed">{t("Assign one workspace-managed Telegram profile to this agent. Changes are stored with Save agent.")}</Text>{isNew ? <Alert color="blue">{t("Save the agent before assigning a Telegram profile.")}</Alert> : <><Select label={t("Telegram profile")} clearable={!bindingQuery.data} searchable disabled={saveAgent.isPending || removeTelegram.isPending} data={telegramChannels.map((channel) => ({ value: channel.channelId, label: channel.displayName }))} value={telegramChannelId} onChange={setTelegramChannelId}/><Switch label={t("Binding enabled")} checked={telegramEnabled} disabled={!telegramChannelId || saveAgent.isPending || removeTelegram.isPending} onChange={(event) => setTelegramEnabled(event.currentTarget.checked)}/>{activeChannel && <Stack gap={3}><Text size="sm" c="dimmed">{t("Status:")} {activeChannel.enabled ? t("Enabled") : t("Disabled")} · {activeChannel.pollingEnabled ? t("Polling") : t("Manual delivery")}</Text><Text size="sm" c="dimmed">{t("Allowed users:")} {activeChannel.allowedUsers?.length ?? 0}</Text></Stack>}<Group><BackendAction><Button size="sm" color="red" variant="light" loading={removeTelegram.isPending} disabled={!bindingQuery.data || saveAgent.isPending} onClick={() => removeTelegram.mutate()}>{t("Remove assignment")}</Button></BackendAction></Group></>}</Stack></Card>
          {!isNew && <AgentEmailRouting currentAgentId={resolvedId} agents={agents}/>} 
        </Stack>
      </div></Tabs.Panel>
      <Tabs.Panel value="instructions" pt="lg"><Card className="glass-panel"><MarkdownEditor enableVisualMode value={markdown} onChange={setMarkdown} mode={markdownMode} onModeChange={setMarkdownMode} height="520px"/></Card></Tabs.Panel>
    </Tabs>
  </Stack>;
}
