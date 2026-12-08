import { formatDateTime as localizeFormatDateTime, numberInputProps } from '../localization/format';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from '../components/BackendAction';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, Modal, NumberInput, SegmentedControl, Select, SimpleGrid, Stack, Switch, Table, Text, Textarea, TextInput } from '@mantine/core';
import { IconPencil, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '../lib/notifications';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/PageHeader';
import { NewItemButton } from '../components/NewItemButton';
import { PageRefreshButton } from '../components/PageRefreshButton';
import { useMobilePageHeader } from '../mobile/MobilePageHeader';
import { AgentAvatar } from '../components/AgentAvatar';
import { MarkdownEditor, type MarkdownEditorMode } from '../components/MarkdownEditor';
import { useScopedUser } from '../hooks/useScopedUser';
import { useConfirmation } from '../components/ConfirmationProvider';
import { api } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { buildSchedule, describeSchedule, jobIdFromName, parseSchedule, validCron, type SchedulePreset, type VisualSchedule } from '../lib/jobSchedule';
import { asList, errorOf, idOf, labelOf, type DeletionImpact, type ScheduledJob, type Skill, type UsageLimitStatus, type WorkflowTemplate } from '../types';
import { IconAction } from '../components/IconAction';

interface JobDraft {
  originalAgentId?: string; originalJobId?: string; jobId: string; agentId: string; name: string; description: string;
  sourceSkillName?: string; enabled: boolean; timeZone: string; executionMode: 'Message' | 'DelegationTemplate'; message: string; workflowId: string; schedule: VisualSchedule;
}
const blankDraft = (agentId = '', message = '', sourceSkillName?: string): JobDraft => ({ jobId: '', agentId, name: '', description: '', enabled: true, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', executionMode: 'Message', message, workflowId: '', schedule: parseSchedule('0 9 * * *'), sourceSkillName });
const fieldValue = (job: ScheduledJob, ...keys: string[]) => keys.map((key) => job[key]).find((value) => value !== undefined);
const timeZones = (() => { try { return (Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? ['UTC']; } catch { return ['UTC']; } })();
const numberOptions = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => ({ value: String(index + from), label: String(index + from).padStart(2, '0') }));

export function JobsPage({ mobileSurface = false }: { mobileSurface?: boolean }) {
  useLocalization();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const confirm = useConfirmation();
  const scope = useScopedUser();
  const mobileHeader = useMobilePageHeader();
  const query = useQuery({ queryKey: queryKeys.jobs(scope.userId), queryFn: () => api.listJobs({ userId: scope.userId }), enabled: Boolean(scope.userId) });
  const usageQuery = useQuery({ queryKey: queryKeys.usage, queryFn: api.usageLimit, refetchInterval: 45_000 });
  const blocked = Boolean((usageQuery.data as UsageLimitStatus | undefined)?.blocked ?? (usageQuery.data as UsageLimitStatus | undefined)?.isBlocked);
  const jobs = asList<ScheduledJob>(query.data, 'jobs', 'items');
  const [draft, setDraft] = useState<JobDraft | null>(null);
  const catalogQuery = useQuery({ queryKey: queryKeys.invocationCatalog(draft?.agentId), queryFn: () => api.invocationCatalog(draft!.agentId), enabled: Boolean(draft?.agentId) });
  const fallbackSkillsQuery = useQuery({ queryKey: queryKeys.skills, queryFn: api.listSkills, enabled: Boolean(draft?.agentId) && catalogQuery.isError });
  const fallbackWorkflowsQuery = useQuery({ queryKey: queryKeys.workflows, queryFn: api.listWorkflows, enabled: Boolean(draft?.agentId) && catalogQuery.isError });
  const catalogSkillEntries = asList<Skill>(catalogQuery.data, 'skills', 'Skills');
  const catalogWorkflowEntries = asList<WorkflowTemplate>(catalogQuery.data, 'workflows', 'Workflows');
  const catalogSkills = catalogSkillEntries.length ? catalogSkillEntries : asList<Skill>(fallbackSkillsQuery.data, 'skills', 'items');
  const workflows = catalogWorkflowEntries.length ? catalogWorkflowEntries : asList<WorkflowTemplate>(fallbackWorkflowsQuery.data, 'templates', 'workflows', 'items');
  const skillCatalogFailed = catalogQuery.isError && fallbackSkillsQuery.isError;
  const workflowCatalogFailed = catalogQuery.isError && fallbackWorkflowsQuery.isError;
  const catalogError = catalogQuery.error ? errorOf(catalogQuery.error).message : '';
  const [messageEditorMode, setMessageEditorMode] = useState<MarkdownEditorMode>('visual');
  const [checkingJobKey, setCheckingJobKey] = useState<string | null>(null);
  const cron = draft ? buildSchedule(draft.schedule) : '';
  const workflowOptions = workflows.map((workflow) => ({ value: idOf(workflow, 'templateId', 'id') ?? '', label: labelOf(workflow) }));
  const agentOptions = scope.agents.map((agent) => ({ value: idOf(agent, 'agentId', 'id') ?? '', label: labelOf(agent) }));
  useEffect(() => {
    if (scope.isLoading || !draft?.agentId) return;
    if (!agentOptions.some((option) => option.value === draft.agentId)) {
      setDraft((current) => current ? { ...current, agentId: '' } : current);
    }
  }, [agentOptions, draft?.agentId, scope.isLoading]);
  const skillCatalogAvailable = catalogQuery.isSuccess || fallbackSkillsQuery.isSuccess;
  const sourceSkillCompatible = Boolean(draft?.sourceSkillName && skillCatalogAvailable && catalogSkills.some((skill) => String(skill.name ?? skill.Name ?? '').toLowerCase() === draft.sourceSkillName!.toLowerCase()));
  const descriptionError = draft && !draft.description.trim() ? 'Description is required.' : undefined;
  const canSave = Boolean(draft && draft.jobId && draft.agentId && draft.name.trim() && !descriptionError && validCron(cron) && (draft.executionMode === 'Message' ? draft.message.trim() : draft.workflowId) && (!draft.sourceSkillName || sourceSkillCompatible));

  const save = useMutation({
    mutationFn: async () => {
      if (!draft) return;
      if (descriptionError) throw new Error(descriptionError);
      const body = { jobId: draft.jobId, name: draft.name.trim(), description: draft.description.trim(), schedule: cron, message: draft.message, enabled: draft.enabled, timeZone: draft.timeZone || null, creatorUserId: scope.userId, executionMode: draft.executionMode, delegationTemplateId: draft.executionMode === 'DelegationTemplate' ? draft.workflowId : null };
      await api.saveJob(scope.userId, draft.agentId, { id: draft.jobId, body });
      if (draft.originalAgentId && draft.originalJobId && (draft.originalAgentId !== draft.agentId || draft.originalJobId !== draft.jobId)) {
        try { await api.deleteJob(scope.userId, draft.originalAgentId, draft.originalJobId); }
        catch { notifications.show({ color: 'orange', get message() { return t("The job was saved, but the previous job key could not be removed."); } }); }
      }
    },
    onSuccess: async () => { setDraft(null); await queryClient.invalidateQueries({ queryKey: ['jobs'] }); },
    onError: (error) => notifications.show({ color: 'red', get title() { return t("Job could not be saved"); }, message: errorOf(error).message }),
  });
  const remove = useMutation({
    mutationFn: ({ agentId, jobId }: { agentId: string; jobId: string }) => api.deleteJob(scope.userId, agentId, jobId),
    onSuccess: async () => { setDraft(null); await queryClient.invalidateQueries({ queryKey: ['jobs'] }); },
    onError: (error) => notifications.show({ color: 'red', get title() { return t("Delete failed"); }, message: errorOf(error).message }),
  });
  const edit = (job?: ScheduledJob) => {
    setMessageEditorMode('visual');
    if (!job) { setDraft(blankDraft(agentOptions[0]?.value)); return; }
    const jobId = String(fieldValue(job, 'jobId', 'id') ?? '');
    const schedule = String(fieldValue(job, 'schedule', 'cron') ?? '0 9 * * *');
    const execution = String(fieldValue(job, 'executionMode', 'mode') ?? 'Message').toLowerCase().includes('delegation') || String(fieldValue(job, 'mode') ?? '').toLowerCase() === 'workflow' ? 'DelegationTemplate' : 'Message';
    setDraft({ originalAgentId: String(job.agentId ?? ''), originalJobId: jobId, jobId, agentId: String(job.agentId ?? ''), name: String(job.name ?? ''), description: String(job.description ?? ''), enabled: Boolean(job.enabled ?? true), timeZone: String(fieldValue(job, 'timeZone', 'timezone') ?? 'UTC'), executionMode: execution, message: String(job.message ?? ''), workflowId: String(fieldValue(job, 'delegationTemplateId', 'workflowId') ?? ''), schedule: parseSchedule(schedule) });
  };
  const requestedSkillParam = searchParams.get('createFromSkill');
  const requestedSkillName = requestedSkillParam?.trim() ?? '';
  const firstAgentId = agentOptions[0]?.value ?? '';
  useEffect(() => {
    if (requestedSkillParam === null || scope.isLoading || !scope.userId) return;
    if (requestedSkillName) {
      setMessageEditorMode('visual');
      setDraft(blankDraft(firstAgentId, `/${requestedSkillName}`, requestedSkillName));
    }
    const next = new URLSearchParams(searchParams);
    next.delete('createFromSkill');
    setSearchParams(next, { replace: true });
  }, [firstAgentId, requestedSkillName, requestedSkillParam, scope.isLoading, scope.userId, searchParams, setSearchParams]);
  const deleteJob = async (job: Pick<ScheduledJob, 'agentId' | 'jobId' | 'id' | 'name'>) => {
    const jobId = String(job.jobId ?? job.id ?? '');
    const agentId = String(job.agentId ?? '');
    const jobKey = `${agentId}:${jobId}`;
    setCheckingJobKey(jobKey);
    let impact: DeletionImpact | undefined;
    let impactError = false;
    try {
      impact = await api.jobDeletionImpact(agentId, jobId);
    } catch {
      impactError = true;
    }
    const confirmed = await confirm({
      get title() { return t("Delete job?"); },
      message: t("Delete “{arg0}” for the selected user? This cannot be undone.", { arg0: job.name ?? jobId }),
      impact,
      impactError,
      impactConsequence: 'Deleting this job may stop configurations that depend on it.',
    });
    setCheckingJobKey(null);
    if (!confirmed) return;
    remove.mutate({ agentId, jobId });
  };
  const updateSchedule = (values: Partial<VisualSchedule>) => setDraft((current) => current ? { ...current, schedule: { ...current.schedule, ...values } } : current);
  const scheduleControls = useMemo(() => draft?.schedule.preset, [draft?.schedule.preset]);

  return <div className="page jobs-page">
    <PageHeader title={t("Jobs")} actions={<><PageRefreshButton loading={query.isFetching || scope.isFetching || usageQuery.isFetching} disabled={!scope.userId} onClick={() => { void query.refetch(); void scope.refresh(); void usageQuery.refetch(); }} />{mobileHeader && <NewItemButton label={t("New job")} disabled={blocked || !scope.userId || !scope.agents.length} onClick={() => edit()} />}</>} />
    <Card className="glass-panel jobs-card" padding="lg">
      <Stack>
        <Group className="jobs-overview-toolbar" justify="space-between" align="flex-end">
          <Group className="jobs-overview-scope" align="flex-end">
            {scope.isAdmin && <Select searchable clearable label={t("Current user")} description={t("Select the user scope for the jobs overview.")} data={scope.users.map((user) => ({ value: user.userId, label: user.displayName || user.email }))} value={scope.userId || null} onChange={(value) => scope.setUserId(value ?? scope.currentUserId)} w={320} />}
            <Badge variant="light">{scope.currentUser?.displayName ?? scope.session?.email ?? scope.userId}</Badge><Badge variant="outline">{jobs.length}  {t("jobs")}</Badge>
          </Group>
          {!mobileHeader && <NewItemButton label={t("New job")} disabled={blocked || !scope.userId || !scope.agents.length} onClick={() => edit()} />}
        </Group>
        {scope.error && <Alert color="red">{errorOf(scope.error).message}</Alert>}
        {!scope.isLoading && !scope.error && scope.userId && !scope.agents.length && <Alert color="orange">{t("Assign a user agent to the selected user, then refresh this page to create a job.")}</Alert>}
        {blocked && <Alert color="orange">{t("Your usage limit has been reached. Job creation is currently unavailable.")}</Alert>}
        {query.isError && <Alert color="red" title={t("Failed to load jobs")}>{errorOf(query.error).message}</Alert>}
        {(query.isLoading || scope.isLoading) && <Group justify="center" py="xl"><Loader /></Group>}
        {!query.isLoading && !query.isError && (mobileSurface ? <div className="mobile-jobs-list" data-testid="mobile-jobs-list">{!jobs.length ? <Text c="dimmed">{t("No jobs are currently assigned to this user.")}</Text> : jobs.map((job) => {
          const jobId = idOf(job, 'jobId', 'id') ?? '';
          const agent = scope.agents.find((item) => idOf(item, 'agentId', 'id') === job.agentId);
          const rawSchedule = String(fieldValue(job, 'schedule', 'cron') ?? '');
          const execution = String(fieldValue(job, 'executionMode', 'mode') ?? 'Message');
          return <Card key={`${job.agentId}:${jobId}`} className="mobile-job-card" withBorder padding="md">
            <Stack gap="md">
              <Group align="flex-start" justify="space-between" wrap="nowrap">
                <Stack gap={3} className="mobile-job-card__heading"><Text fw={750} className="mobile-job-card__title">{job.name || jobId}</Text><Text size="sm" c="dimmed">{describeSchedule(rawSchedule)}</Text></Stack>
                <Badge color={job.enabled ? 'teal' : 'gray'} className="mobile-job-card__state">{job.enabled ? t("Active") : t("Paused")}</Badge>
              </Group>
              <Group gap="sm" wrap="nowrap" className="mobile-job-card__agent"><AgentAvatar agent={agent} size={38} /><Stack gap={0} className="mobile-job-card__agent-copy"><Text size="xs" c="dimmed" tt="uppercase" fw={700}>{t("Agent")}</Text><Text fw={600}>{labelOf(agent ?? {}, String(job.agentId ?? 'Unknown'))}</Text></Stack></Group>
              <div className="mobile-job-card__description"><Text size="xs" c="dimmed" tt="uppercase" fw={700} mb={3}>{t("Description")}</Text><Text>{job.description || t("No description.")}</Text></div>
              <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
                <Stack gap={4} className="mobile-job-card__meta"><Badge variant="outline">{execution.toLowerCase().includes('delegation') ? t("Workflow") : t("Message")}</Badge><Text size="xs" c="dimmed">{t("Updated")} {localizeFormatDateTime(new Date(String(job.updatedAt ?? '')))}</Text></Stack>
                <Group gap="xs" wrap="nowrap"><IconAction label={t("Edit {arg0}", { arg0: job.name ?? jobId })} variant="light" onClick={() => edit(job)}><IconPencil size={16} /></IconAction><BackendAction><IconAction label={t("Delete {arg0}", { arg0: job.name ?? jobId })} color="red" variant="light" loading={(remove.isPending && remove.variables?.jobId === jobId) || checkingJobKey === `${job.agentId}:${jobId}`} onClick={() => void deleteJob(job)}><IconTrash size={16} /></IconAction></BackendAction></Group>
              </Group>
            </Stack>
          </Card>;
        })}</div> : <Table.ScrollContainer minWidth={960}><Table stickyHeader highlightOnHover verticalSpacing="md"><Table.Thead><Table.Tr><Table.Th>{t("Job")}</Table.Th><Table.Th>{t("Frequency")}</Table.Th><Table.Th>{t("Agent")}</Table.Th><Table.Th>{t("Description")}</Table.Th><Table.Th>{t("Status")}</Table.Th><Table.Th>{t("Actions")}</Table.Th></Table.Tr></Table.Thead><Table.Tbody>{!jobs.length ? <Table.Tr><Table.Td colSpan={6}><Text c="dimmed">{t("No jobs are currently assigned to this user.")}</Text></Table.Td></Table.Tr> : jobs.map((job) => {
          const jobId = idOf(job, 'jobId', 'id') ?? '';
          const agent = scope.agents.find((item) => idOf(item, 'agentId', 'id') === job.agentId);
          const rawSchedule = String(fieldValue(job, 'schedule', 'cron') ?? '');
          const execution = String(fieldValue(job, 'executionMode', 'mode') ?? 'Message');
          return <Table.Tr key={`${job.agentId}:${jobId}`}><Table.Td><Text fw={700}>{job.name || jobId}</Text></Table.Td><Table.Td><Text>{describeSchedule(rawSchedule)}</Text></Table.Td><Table.Td><Group wrap="nowrap"><AgentAvatar agent={agent} size={38} /><Text>{labelOf(agent ?? {}, String(job.agentId ?? 'Unknown'))}</Text></Group></Table.Td><Table.Td><Text lineClamp={3}>{job.description || t("No description.")}</Text></Table.Td><Table.Td><Badge color={job.enabled ? 'teal' : 'gray'}>{job.enabled ? t("Active") : t("Paused")}</Badge><Badge variant="outline" ml="xs">{execution.toLowerCase().includes('delegation') ? t("Workflow") : t("Message")}</Badge><Text size="xs" c="dimmed" mt="xs">{t("Updated")} {localizeFormatDateTime(new Date(String(job.updatedAt ?? '')))}</Text></Table.Td><Table.Td><Group gap="xs" wrap="nowrap"><IconAction label={t("Edit {arg0}", { arg0: job.name ?? jobId })} variant="light" onClick={() => edit(job)}><IconPencil size={16} /></IconAction><BackendAction><IconAction label={t("Delete {arg0}", { arg0: job.name ?? jobId })} color="red" variant="light" loading={(remove.isPending && remove.variables?.jobId === jobId) || checkingJobKey === `${job.agentId}:${jobId}`} onClick={() => void deleteJob(job)}><IconTrash size={16} /></IconAction></BackendAction></Group></Table.Td></Table.Tr>;
        })}</Table.Tbody></Table></Table.ScrollContainer>)}
      </Stack>
    </Card>

    <Modal opened={Boolean(draft)} onClose={() => setDraft(null)} title={draft?.originalJobId ? t("Edit job") : t("Create job")} size="xl" centered closeButtonProps={{ 'aria-label': t("Close job editor") }}>
      {draft && <Stack><Select searchable label={t("Agent")} data={agentOptions} value={draft.agentId || null} onChange={(value) => setDraft({ ...draft, agentId: value ?? '' })} />
        {draft.sourceSkillName && (catalogQuery.isLoading || (catalogQuery.isError && fallbackSkillsQuery.isLoading)) && <Alert color="blue">{t("Checking whether the selected agent can invoke /")}{draft.sourceSkillName}…</Alert>}
        {draft.sourceSkillName && skillCatalogFailed && <Alert color="red" title={t("Skill compatibility could not be verified")}>{catalogError}</Alert>}
        {draft.sourceSkillName && skillCatalogAvailable && !sourceSkillCompatible && <Alert color="orange" title={t("Skill unavailable for this agent")}>{t("The selected agent cannot invoke /")}{draft.sourceSkillName}{t(". Choose an agent that has access to this skill.")}</Alert>}
        <TextInput label={t("Name")} value={draft.name} onChange={(event) => { const name = event.currentTarget.value; setDraft({ ...draft, name, jobId: draft.originalJobId ? draft.jobId : jobIdFromName(name) }); }} /><Textarea label={t("Description")} required error={descriptionError} minRows={2} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.currentTarget.value })} />
        <Stack gap="sm"><div><Text fw={700}>{t("Schedule")}</Text><Text size="sm" c="dimmed">{t("Choose a common schedule or enter a five-field cron expression.")}</Text></div><SegmentedControl fullWidth value={draft.schedule.preset} onChange={(value) => updateSchedule({ preset: value as SchedulePreset })} data={[{ get label() { return t("Daily"); }, value: 'daily' }, { get label() { return t("Weekdays"); }, value: 'weekdays' }, { get label() { return t("Weekly"); }, value: 'weekly' }, { get label() { return t("Monthly"); }, value: 'monthly' }, { get label() { return t("Every X min"); }, value: 'every-minutes' }, { get label() { return t("Every X hrs"); }, value: 'every-hours' }, { get label() { return t("Custom"); }, value: 'custom' }]} />
          {scheduleControls !== 'custom' && <SimpleGrid cols={{ base: 1, sm: 3 }}>{['every-minutes', 'every-hours'].includes(scheduleControls ?? '') && <NumberInput {...numberInputProps()} label={t("Interval")} min={1} max={scheduleControls === 'every-minutes' ? 59 : 23} value={draft.schedule.interval} onChange={(value) => updateSchedule({ interval: Number(value) || 1 })} />}{!['every-minutes', 'every-hours'].includes(scheduleControls ?? '') && <Select label={t("Hour")} data={numberOptions(0, 23)} value={String(draft.schedule.hour)} onChange={(value) => updateSchedule({ hour: Number(value) })} />}{scheduleControls !== 'every-minutes' && <Select label={t("Minute")} data={numberOptions(0, 59)} value={String(draft.schedule.minute)} onChange={(value) => updateSchedule({ minute: Number(value) })} />}{scheduleControls === 'weekly' && <Select label={t("Weekday")} data={numberOptions(0, 6)} value={String(draft.schedule.weekday)} onChange={(value) => updateSchedule({ weekday: Number(value) })} />}{scheduleControls === 'monthly' && <NumberInput {...numberInputProps()} label={t("Day of month")} min={1} max={31} value={draft.schedule.dayOfMonth} onChange={(value) => updateSchedule({ dayOfMonth: Number(value) || 1 })} />}</SimpleGrid>}
          <SimpleGrid cols={{ base: 1, sm: 2 }}><Select searchable label={t("Time zone")} data={timeZones} value={draft.timeZone || null} onChange={(value) => setDraft({ ...draft, timeZone: value ?? 'UTC' })} /><TextInput label={scheduleControls === 'custom' ? t("Cron definition") : t("Cron preview")} value={cron} readOnly={scheduleControls !== 'custom'} error={!validCron(cron) ? t("Enter exactly five cron fields.") : undefined} onChange={(event) => updateSchedule({ raw: event.currentTarget.value })} ff="monospace" /></SimpleGrid><TextInput label={t("Frequency summary")} value={describeSchedule(cron)} readOnly /></Stack>
        <Stack gap="sm"><Text fw={700}>{t("Execution")}</Text><SegmentedControl value={draft.executionMode} onChange={(value) => setDraft({ ...draft, executionMode: value as JobDraft['executionMode'] })} data={[{ get label() { return t("Message job"); }, value: 'Message' }, { get label() { return t("Workflow"); }, value: 'DelegationTemplate' }]} />{draft.executionMode === 'Message' ? <MarkdownEditor enableVisualMode value={draft.message} onChange={(message) => setDraft({ ...draft, message })} mode={messageEditorMode} onModeChange={setMessageEditorMode} height="clamp(300px, 42vh, 440px)" editorLabel={t("Job message Markdown editor")} previewLabel={t("Job message Markdown preview")} placeholder={t("# Scheduled request\\nDescribe what the agent should do…")} /> : <Stack>{workflowCatalogFailed && <Alert color="red" title={t("Workflows could not be loaded")}>{catalogError}</Alert>}<Select searchable label={t("Workflow")} data={workflowOptions} value={draft.workflowId || null} loading={catalogQuery.isLoading || fallbackWorkflowsQuery.isLoading} disabled={workflowCatalogFailed} onChange={(value) => setDraft({ ...draft, workflowId: value ?? '' })} /><MarkdownEditor enableVisualMode value={draft.message} onChange={(message) => setDraft({ ...draft, message })} mode={messageEditorMode} onModeChange={setMessageEditorMode} height="clamp(220px, 32vh, 340px)" editorLabel={t("Workflow input Markdown editor")} previewLabel={t("Workflow input Markdown preview")} placeholder={t("Optional input for root workflow nodes…")} /></Stack>}</Stack><Switch label={t("Enabled")} checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.currentTarget.checked })} /><Group justify="space-between">{draft.originalJobId ? <BackendAction><Button color="red" variant="light" loading={remove.isPending || checkingJobKey === `${draft.originalAgentId}:${draft.originalJobId}`} onClick={() => void deleteJob({ jobId: draft.originalJobId, agentId: draft.originalAgentId, name: draft.name })}>{t("Delete job")}</Button></BackendAction> : <span />}<Group><Button variant="subtle" onClick={() => setDraft(null)}>{t("Cancel")}</Button><BackendAction><Button loading={save.isPending} disabled={!canSave || blocked} onClick={() => save.mutate()}>{draft.originalJobId ? t("Save changes") : t("Create job")}</Button></BackendAction></Group></Group></Stack>}
    </Modal>
  </div>;
}
