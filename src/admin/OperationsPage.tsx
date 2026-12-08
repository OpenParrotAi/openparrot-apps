import { enumLabel } from '../localization/translate';
import { formatDateTime as localizeFormatDateTime, formatNumber as localizeFormatNumber } from '../localization/format';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from '../components/BackendAction';
import { useEffect, useMemo, useState } from 'react';
import { Accordion, Alert, Badge, Button, Card, Group, Loader, Select, Stack, Table, Text } from '@mantine/core';
import { notifications } from '../lib/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconActivity, IconAlertCircle, IconCopy, IconDownload, IconPlayerPlay, IconRefresh, IconTrash } from '@tabler/icons-react';
import { useSearchParams } from 'react-router-dom';
import { AgentAvatar } from '../components/AgentAvatar';
import { api } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { asList, asRecord, errorOf, type AdminRun, type AdminRunStep, type Agent, type DeadLetter, type JsonRecord, type WorkflowRun, type WorkflowRunNode } from '../types';
import { AdminPageHeader } from './AdminPage';
import { useConfirmation } from '../components/ConfirmationProvider';
import { copyTextToClipboard } from '../lib/clipboard';
import { providerDisplayName } from '../lib/providers';
import { IconAction } from '../components/IconAction';

const field = (record: JsonRecord, ...keys: string[]) => keys.map((key) => record[key]).find((value) => value !== undefined && value !== null);
const text = (record: JsonRecord, ...keys: string[]) => String(field(record, ...keys) ?? '');
const number = (record: JsonRecord, ...keys: string[]) => Number(field(record, ...keys) ?? 0) || 0;
const normalizeAgent = (value: unknown): Agent => { const row = asRecord(value); return { ...row, agentId: text(row, 'agentId', 'AgentId', 'id', 'Id'), displayName: text(row, 'displayName', 'DisplayName', 'name', 'Name') || t("Unnamed agent"), provider: text(row, 'provider', 'Provider'), model: text(row, 'model', 'Model'), avatarUpdatedAt: text(row, 'avatarUpdatedAt', 'AvatarUpdatedAt') || undefined }; };
const normalizeRun = (value: unknown): AdminRun => { const row = asRecord(value); return { ...row, runId: text(row, 'runId', 'RunId', 'id', 'Id'), agentId: text(row, 'agentId', 'AgentId'), userId: text(row, 'userId', 'UserId'), status: text(row, 'status', 'Status'), channel: text(row, 'channel', 'Channel'), jobId: text(row, 'jobId', 'JobId') || null, createdAt: text(row, 'createdAt', 'CreatedAt'), startedAt: text(row, 'startedAt', 'StartedAt'), completedAt: text(row, 'completedAt', 'CompletedAt'), resultSummary: text(row, 'resultSummary', 'ResultSummary') || null, failureReason: text(row, 'failureReason', 'FailureReason') || null, inputTokens: number(row, 'inputTokens', 'InputTokens'), outputTokens: number(row, 'outputTokens', 'OutputTokens'), estimatedCost: number(row, 'estimatedCost', 'EstimatedCost') }; };
const normalizeStep = (value: unknown): AdminRunStep => { const row = asRecord(value); return { ...row, stepId: text(row, 'stepId', 'StepId', 'id', 'Id'), stepOrder: number(row, 'stepOrder', 'StepOrder'), stepType: text(row, 'stepType', 'StepType'), status: text(row, 'status', 'Status'), name: text(row, 'name', 'Name') || null, input: text(row, 'input', 'Input') || null, output: text(row, 'output', 'Output') || null, error: text(row, 'error', 'Error') || null, startedAt: text(row, 'startedAt', 'StartedAt'), completedAt: text(row, 'completedAt', 'CompletedAt') || null }; };
const normalizePlanNode = (value: unknown): WorkflowRunNode => { const row = asRecord(value); return { ...row, nodeId: text(row, 'nodeId', 'NodeId'), targetAgentId: text(row, 'targetAgentId', 'TargetAgentId'), status: text(row, 'status', 'Status'), childRunId: text(row, 'childRunId', 'ChildRunId') || null, finalText: text(row, 'finalText', 'FinalText') || null, failureReason: text(row, 'failureReason', 'FailureReason') || null }; };
export const normalizeWorkflowPlan = (value: unknown): WorkflowRun => { const row = asRecord(value); return { ...row, planId: text(row, 'planId', 'PlanId', 'id', 'Id'), templateId: text(row, 'templateId', 'TemplateId') || undefined, ownerAgentId: text(row, 'ownerAgentId', 'OwnerAgentId'), ownerUserId: text(row, 'ownerUserId', 'OwnerUserId'), status: text(row, 'status', 'Status'), failureReason: text(row, 'failureReason', 'FailureReason') || null, createdAt: text(row, 'createdAt', 'CreatedAt'), completedAt: text(row, 'completedAt', 'CompletedAt') || null, nodes: asList(field(row, 'nodes', 'Nodes')).map(normalizePlanNode) }; };

const formatDate = (value?: string | null) => { if (!value) return 'n/a'; const date = new Date(value); return Number.isNaN(date.getTime()) ? 'n/a' : localizeFormatDateTime(date); };
const formatPayload = (value?: string | null) => { if (!value?.trim()) return ''; try { return JSON.stringify(JSON.parse(value), null, 2); } catch { return value.trim(); } };
const runStatusColor = (value: unknown) => {
  const status = String(value ?? '').replace(/[ _-]/g, '').toLowerCase();
  return status === 'failed' ? 'red' : status === 'cancelled' ? 'gray' : undefined;
};
export function summarizeRunContent(value: string | null | undefined, maximumWords = 50) {
  const words = value?.trim().split(/\s+/).filter(Boolean) ?? [];
  return words.length > maximumWords ? `${words.slice(0, maximumWords).join(' ')}...` : words.join(' ');
}
const accordionValueOf = (step: AdminRunStep) => step.stepId || `step-${step.stepOrder}`;
export function buildRunStepsMarkdown(run: AdminRun, steps: AdminRunStep[], agentLabel: string) {
  const lines = [`# ${t('Run steps export')}`, '', `- ${t('Run')}: ${run.runId}`, `- ${t('Agent')}: ${agentLabel}`, `- ${t('User')}: ${run.userId || 'n/a'}`, `- ${t('Channel')}: ${run.channel || 'n/a'}`, `- ${t('Status')}: ${run.status || 'n/a'}`, `- ${t('Created')}: ${formatDate(run.createdAt)}`, ''];
  [...steps].sort((a, b) => a.stepOrder - b.stepOrder).forEach((step) => {
    lines.push(`## ${step.stepOrder}. ${step.stepType}${step.name ? ` — ${step.name}` : ''}`, '', `**${t('Status')}:** ${step.status || 'n/a'}`, '');
    if (step.error) lines.push(`**${t('Error')}:** ${step.error}`, '');
    for (const [label, value] of [['Input', step.input], ['Output', step.output]] as const) if (value) lines.push(`### ${t(label)}`, '', '```json', formatPayload(value), '```', '');
  });
  return `${lines.join('\n').trim()}\n`;
}

function QueryError({ error }: { error: unknown }) {
  useLocalization(); return <Alert color="red" icon={<IconAlertCircle size={16} />}>{errorOf(error).message}</Alert>; }

export function OperationsPage() {
  const { language } = useLocalization();
  const confirmDelete = useConfirmation();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const selectedAgentId = params.get('agentId') ?? '';
  const selectedRunId = params.get('runId') ?? '';
  const selectedPlanId = params.get('planId') ?? '';
  const [agentInput, setAgentInput] = useState(selectedAgentId);
  const [openStepId, setOpenStepId] = useState<string | null>(null);
  const [copyingRun, setCopyingRun] = useState(false);
  const agentsQuery = useQuery({ queryKey: queryKeys.adminAgents, queryFn: api.adminListAgents });
  const agents = useMemo(() => asList(agentsQuery.data, 'agents', 'Agents', 'items', 'Items')
    .map(normalizeAgent)
    .filter((agent) => agent.agentId)
    .sort((a, b) => String(a.displayName ?? '').localeCompare(String(b.displayName ?? ''), language, { sensitivity: 'base' }) || a.agentId.localeCompare(b.agentId)), [agentsQuery.data, language]);
  const runtimeQuery = useQuery({ queryKey: queryKeys.adminAgentRuntime(selectedAgentId), queryFn: () => api.adminGetAgentRuntime(selectedAgentId), enabled: Boolean(selectedAgentId) });
  const runsQuery = useQuery({ queryKey: ['admin', 'runs', selectedAgentId], queryFn: () => api.adminListAgentRuns(selectedAgentId, 20), enabled: Boolean(selectedAgentId) });
  const runs = useMemo(() => asList(runsQuery.data, 'runs', 'Runs', 'items', 'Items').map(normalizeRun), [runsQuery.data]);
  const runQuery = useQuery({ queryKey: ['admin', 'run', selectedRunId], queryFn: () => api.adminGetRun(selectedRunId), enabled: Boolean(selectedRunId) });
  const stepsQuery = useQuery({ queryKey: ['admin', 'run-steps', selectedRunId], queryFn: () => api.adminGetRunSteps(selectedRunId), enabled: Boolean(selectedRunId) });
  const run = runQuery.data ? normalizeRun(runQuery.data) : undefined;
  const steps = useMemo(() => asList(stepsQuery.data, 'steps', 'Steps', 'items', 'Items').map(normalizeStep).sort((a, b) => a.stepOrder - b.stepOrder), [stepsQuery.data]);
  const deadQuery = useQuery({ queryKey: ['admin', 'dead-letters', selectedAgentId], queryFn: () => api.adminListDeadLetters(selectedAgentId || undefined, 50) });
  const deadLetters = asList<DeadLetter>(deadQuery.data, 'deadLetters', 'DeadLetters', 'items', 'Items');
  const selectedAgent = agents.find((agent) => agent.agentId === selectedAgentId);
  const planQuery = useQuery({ queryKey: ['admin', 'workflow-plan', selectedPlanId], queryFn: () => api.adminGetWorkflowPlan(selectedPlanId), enabled: Boolean(selectedPlanId) });
  const plan = planQuery.data ? normalizeWorkflowPlan(planQuery.data) : undefined;
  const failedPlanNodes = (plan?.nodes ?? []).filter((node) => ['failed', 'deadlettered'].includes(String(node.status).toLowerCase()));
  const failedChildRuns = failedPlanNodes.filter((node) => Boolean(node.childRunId && node.targetAgentId));
  const firstStepId = steps[0] ? accordionValueOf(steps[0]) : null;
  const runStepsMarkdown = run && steps.length ? buildRunStepsMarkdown(run, steps, selectedAgent?.displayName ?? run.agentId) : '';

  useEffect(() => { setAgentInput(selectedAgentId); }, [selectedAgentId]);
  useEffect(() => { setOpenStepId(firstStepId); }, [firstStepId, selectedRunId]);
  useEffect(() => {
    if (!selectedAgentId || runsQuery.isLoading) return;
    if (!runs.length || selectedRunId || selectedPlanId) return;
    setParams({ agentId: selectedAgentId, runId: runs[0]!.runId }, { replace: true });
  }, [runs, runsQuery.isLoading, selectedAgentId, selectedRunId, selectedPlanId, setParams]);
  useEffect(() => {
    if (!run?.agentId || selectedAgentId) return;
    const next = new URLSearchParams(params);
    next.set('agentId', run.agentId);
    setParams(next, { replace: true });
  }, [params, run?.agentId, selectedAgentId, setParams]);
  useEffect(() => {
    if (!plan || selectedRunId || failedChildRuns.length !== 1) return;
    const node = failedChildRuns[0]!;
    setParams({ planId: plan.planId ?? selectedPlanId, agentId: node.targetAgentId!, runId: node.childRunId! }, { replace: true });
  }, [failedChildRuns, plan, selectedPlanId, selectedRunId, setParams]);

  const refresh = () => Promise.all([agentsQuery.refetch(), deadQuery.refetch(), ...(selectedAgentId ? [runtimeQuery.refetch(), runsQuery.refetch()] : []), ...(selectedRunId ? [runQuery.refetch(), stepsQuery.refetch()] : []), ...(selectedPlanId ? [planQuery.refetch()] : [])]);
  const deadMutation = useMutation({ mutationFn: async ({ action, id }: { action: 'replay' | 'delete'; id?: string }) => action === 'replay' ? (id ? api.adminReplayDeadLetter(id) : api.adminReplayDeadLetters(selectedAgentId || undefined)) : (id ? api.adminDeleteDeadLetter(id) : api.adminDeleteDeadLetters(selectedAgentId || undefined)), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['admin', 'dead-letters'] }); notifications.show({ color: 'teal', get message() { return t("Dead-letter queue updated."); } }); }, onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  const exportRun = async () => { if (!run || !runStepsMarkdown) return; try { const saved = await api.exportAdminMarkdown(`run-${run.runId}-steps.md`, runStepsMarkdown); if (saved) notifications.show({ color: 'teal', get message() { return t("Run steps exported."); } }); } catch (error) { notifications.show({ color: 'red', message: errorOf(error).message }); } };
  const copyRun = async () => { if (!runStepsMarkdown || copyingRun) return; setCopyingRun(true); try { await copyTextToClipboard(runStepsMarkdown); notifications.show({ color: 'teal', get message() { return t("Run steps copied to clipboard."); } }); } catch (error) { notifications.show({ color: 'red', message: errorOf(error).message }); } finally { setCopyingRun(false); } };

  return <Stack gap="lg">
    <AdminPageHeader title={t("Operations")} action={<IconAction label={t("Refresh operations")} variant="light" loading={[agentsQuery, runtimeQuery, runsQuery, runQuery, stepsQuery, deadQuery, planQuery].some((query) => query.isFetching)} onClick={() => void refresh()}><IconRefresh size={17}/></IconAction>} />
    {selectedPlanId && <Card className="glass-panel admin-card"><Stack><Group justify="space-between"><Text fw={700}>{t("Workflow run")}</Text>{plan && <Badge color={String(plan.status).toLowerCase() === 'failed' ? 'red' : 'gray'} variant="light">{plan.status || t("Unknown")}</Badge>}</Group>{planQuery.isLoading && <Loader size="sm" />}{planQuery.isError && <QueryError error={planQuery.error} />}{plan && <><Text size="sm" c="dimmed">{t("Plan")} {plan.planId}</Text>{plan.failureReason && <Alert color="red">{plan.failureReason}</Alert>}<Stack gap="xs">{(plan.nodes ?? []).map((node) => <Card key={node.nodeId} withBorder><Group justify="space-between" align="center"><div><Text fw={650}>{node.nodeId || t("Workflow node")}</Text><Text size="xs" c="dimmed">{node.targetAgentId || t("Unknown agent")}{node.failureReason ? t(" · {arg0}", { arg0: node.failureReason }) : ''}</Text></div><Group gap="xs"><Badge color={String(node.status).toLowerCase() === 'failed' ? 'red' : String(node.status).toLowerCase() === 'skipped' ? 'orange' : 'gray'} variant="light">{node.status || t("Unknown")}</Badge>{node.childRunId && node.targetAgentId && <IconAction label={t("Open child run {arg0}", { arg0: node.childRunId })} size="sm" variant="light" onClick={() => setParams({ planId: plan.planId ?? selectedPlanId, agentId: node.targetAgentId!, runId: node.childRunId! })}><IconActivity size={15}/></IconAction>}</Group></Group></Card>)}</Stack>{!(plan.nodes ?? []).some((node) => node.childRunId) && <Text c="dimmed">{t("This workflow has no inspectable child run. Its plan and node failure states are shown above.")}</Text>}</>}</Stack></Card>}
    <Card className="glass-panel admin-card"><Stack>
      <Text fw={700}>{t("Runtime snapshot")}</Text>
      <Group align="flex-end"><Select label={t("Agent")} searchable clearable placeholder={t("Select an agent")} style={{ flex: 1 }} value={agentInput || null} data={agents.map((agent) => ({ value: agent.agentId, label: agent.displayName ?? agent.agentId }))} onChange={(value) => setAgentInput(value ?? '')} /><Button disabled={!agentInput} onClick={() => setParams(agentInput ? { agentId: agentInput } : {})}>{t("Load")}</Button></Group>
      {agentsQuery.isLoading && <Loader size="sm" />}{agentsQuery.isError && <QueryError error={agentsQuery.error} />}
      {selectedAgent && <Group className="admin-subcard"><AgentAvatar agent={selectedAgent} size={58} /><Stack gap={2}><Text fw={700}>{selectedAgent.displayName}</Text><Text c="dimmed">{selectedAgent.provider ? providerDisplayName(String(selectedAgent.provider)) : '—'} · {String(selectedAgent.model || '—')}</Text></Stack></Group>}
      {runtimeQuery.isError && <QueryError error={runtimeQuery.error} />}
      {selectedAgentId && <pre className="admin-pre admin-runtime-pre">{JSON.stringify(runtimeQuery.data ?? {}, null, 2)}</pre>}
      {selectedAgentId && <><Group justify="space-between"><Text fw={700}>{t("Latest 20 runs")}</Text><Badge variant="light">{runs.length}</Badge></Group>{runsQuery.isError && <QueryError error={runsQuery.error} />}<Table.ScrollContainer className="operations-runs-table" minWidth={880} maxHeight={420}><Table highlightOnHover stickyHeader><Table.Thead><Table.Tr><Table.Th>{t("Status")}</Table.Th><Table.Th>{t("Job")}</Table.Th><Table.Th>{t("Created")}</Table.Th><Table.Th>{t("Usage")}</Table.Th><Table.Th>{t("Summary")}</Table.Th></Table.Tr></Table.Thead><Table.Tbody>{runs.map((item) => <Table.Tr key={item.runId} data-selected={item.runId === selectedRunId || undefined} style={{ cursor: 'pointer' }} onClick={() => setParams({ agentId: selectedAgentId, runId: item.runId })}><Table.Td><Badge color={runStatusColor(item.status)} variant="light">{item.status || t("Unknown")}</Badge></Table.Td><Table.Td>{item.jobId || t("Manual")}</Table.Td><Table.Td>{formatDate(item.createdAt)}</Table.Td><Table.Td>{localizeFormatNumber((item.inputTokens ?? 0))}  {t("in /")} {localizeFormatNumber((item.outputTokens ?? 0))}  {t("out")}</Table.Td><Table.Td>{summarizeRunContent(item.resultSummary || item.failureReason) || t("Select to inspect")}</Table.Td></Table.Tr>)}</Table.Tbody></Table></Table.ScrollContainer>{!runsQuery.isLoading && !runs.length && <Text c="dimmed">{t("No recent runs for this agent.")}</Text>}</>}
    </Stack></Card>
    <Card className="glass-panel admin-card"><Stack><Group justify="space-between"><Text fw={700}>{t("Run steps")}</Text><Group gap="xs"><IconAction label={t("Copy run steps to clipboard")} size="sm" variant="light" loading={copyingRun} disabled={!runStepsMarkdown} onClick={() => void copyRun()}><IconCopy size={15} /></IconAction><IconAction label={t("Export run steps")} size="sm" variant="light" disabled={!runStepsMarkdown} onClick={() => void exportRun()}><IconDownload size={15} /></IconAction></Group></Group>{runQuery.isError && <QueryError error={runQuery.error} />}{stepsQuery.isError && <QueryError error={stepsQuery.error} />}{run && <Stack gap="xs" className="admin-subcard"><Group gap="xs"><Badge color={runStatusColor(run.status)}>{enumLabel(run.status)}</Badge><Badge variant="outline">{run.channel}</Badge></Group><Text fw={700}>{t("Run")} {run.runId}</Text><Text c="dimmed">{t("Agent")} {run.agentId}  {t("· User")} {run.userId || t("n/a")} · {formatDate(run.createdAt)}</Text></Stack>}{steps.length > 0 && <Accordion className="operations-steps-accordion" variant="separated" value={openStepId} onChange={setOpenStepId} keepMounted={false}>{steps.map((step) => { const title = `${step.stepOrder}. ${step.stepType}${step.name ? ` — ${step.name}` : ''}`; return <Accordion.Item key={accordionValueOf(step)} value={accordionValueOf(step)}><Accordion.Control><Group justify="space-between" wrap="nowrap"><Text fw={700}>{title}</Text><Badge color={runStatusColor(step.status)} variant="light">{step.status || t("Unknown")}</Badge></Group></Accordion.Control><Accordion.Panel><div className="operations-step-content" tabIndex={0} aria-label={t("Details for {arg0}", { arg0: title })}><Stack gap="xs">{step.error && <Alert color="red">{step.error}</Alert>}{step.input && <><Text size="sm" fw={650}>{t("Input")}</Text><pre className="admin-pre">{formatPayload(step.input)}</pre></>}{step.output && <><Text size="sm" fw={650}>{t("Output")}</Text><pre className="admin-pre">{formatPayload(step.output)}</pre></>}</Stack></div></Accordion.Panel></Accordion.Item>; })}</Accordion>}{!selectedRunId && <Text c="dimmed">{t("Select an agent and run to inspect execution steps.")}</Text>}</Stack></Card>
    <Card className="glass-panel admin-card"><Stack><Group justify="space-between"><Group><Text fw={700}>{t("Dead letters")}</Text><Badge variant="light">{deadLetters.length}</Badge></Group><Group><BackendAction><Button size="xs" variant="light" disabled={!deadLetters.length || deadMutation.isPending} onClick={() => confirm(t("Replay all visible dead letters?")) && deadMutation.mutate({ action: 'replay' })}>{t("Replay all")}</Button></BackendAction><BackendAction><Button size="xs" color="red" variant="light" disabled={!deadLetters.length || deadMutation.isPending} onClick={async () => { if (await confirmDelete({ get title() { return t("Delete all dead letters?"); }, get message() { return t("Permanently delete every visible dead-letter record?"); } })) deadMutation.mutate({ action: 'delete' }); }}>{t("Delete all")}</Button></BackendAction></Group></Group>{deadQuery.isError && <QueryError error={deadQuery.error} />}<Table.ScrollContainer minWidth={720}><Table><Table.Thead><Table.Tr><Table.Th>{t("Agent")}</Table.Th><Table.Th>{t("Channel")}</Table.Th><Table.Th>{t("Failure")}</Table.Th><Table.Th>{t("Created")}</Table.Th><Table.Th /></Table.Tr></Table.Thead><Table.Tbody>{deadLetters.map((letter, index) => { const row = asRecord(letter); const id = text(row, 'deadLetterId', 'DeadLetterId', 'id', 'Id') || String(index); return <Table.Tr key={id}><Table.Td>{text(row, 'agentId', 'AgentId') || '—'}</Table.Td><Table.Td>{text(row, 'channel', 'Channel') || '—'}</Table.Td><Table.Td>{text(row, 'failure', 'Failure', 'error', 'Error')}</Table.Td><Table.Td>{formatDate(text(row, 'createdAt', 'CreatedAt'))}</Table.Td><Table.Td><Group gap="xs" justify="flex-end"><BackendAction><IconAction label={t("Replay dead letter {arg0}", { arg0: id })} size="sm" variant="light" onClick={() => deadMutation.mutate({ action: 'replay', id })}><IconPlayerPlay size={14}/></IconAction></BackendAction><BackendAction><IconAction label={t("Delete dead letter {arg0}", { arg0: id })} size="sm" color="red" variant="subtle" onClick={async () => { if (await confirmDelete({ get title() { return t("Delete dead letter?"); }, message: t("Permanently delete dead-letter record {arg0}?", { arg0: id }) })) deadMutation.mutate({ action: 'delete', id }); }}><IconTrash size={14} /></IconAction></BackendAction></Group></Table.Td></Table.Tr>; })}</Table.Tbody></Table></Table.ScrollContainer>{!deadQuery.isLoading && !deadLetters.length && <Text c="dimmed">{t("No dead letters.")}</Text>}</Stack></Card>
  </Stack>;
}
