import { formatDateTime as localizeFormatDateTime } from '../localization/format';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from '../components/BackendAction';
import { useDeferredValue, useEffect, useRef, useState, type DragEvent } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, Menu, Modal, Select, Stack, Text, TextInput, Tooltip } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconAlertTriangle, IconArrowRight, IconClock, IconHierarchy3, IconPencil, IconSearch, IconSparkles, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '../lib/notifications';
import { Link } from 'react-router-dom';
import { api } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { asList, errorOf, idOf, labelOf, type AgentTask, type UsageLimitStatus } from '../types';
import { ErrorState } from '../components/States';
import { PageHeader } from '../components/PageHeader';
import { NewItemButton } from '../components/NewItemButton';
import { PageRefreshButton } from '../components/PageRefreshButton';
import { useMobilePageHeader } from '../mobile/MobilePageHeader';
import { useScopedUser } from '../hooks/useScopedUser';
import { useConfirmation } from '../components/ConfirmationProvider';
import { Markdown } from '../components/Markdown';
import { MarkdownEditor, type MarkdownEditorMode } from '../components/MarkdownEditor';
import { useMarkdownNavigation } from '../lib/useMarkdownNavigation';
import { readTaskDragPayload, writeTaskDragPayload } from '../lib/taskDrag';
import { IconAction } from '../components/IconAction';

const columns = [
  { status: 'Backlog', get title() { return t("Backlog"); }, get description() { return t("Draft tasks that can still be edited before dispatch."); }, color: 'gray' },
  { status: 'Todos', get title() { return t("Todos"); }, get description() { return t("Queued for execution after leaving backlog."); }, color: 'yellow' },
  { status: 'InProgress', get title() { return t("In progress"); }, get description() { return t("The agent is working or waiting for your input."); }, color: 'orange' },
  { status: 'Done', get title() { return t("Done"); }, get description() { return t("Completed work and configuration-only runs are grouped here."); }, color: 'teal' },
  { status: 'Failed', get title() { return t("Failed"); }, get description() { return t("Execution ended with a failure reason and can be discarded."); }, color: 'red' },
] as const;

const normalizedStatus = (value: unknown) => String(value ?? 'Backlog').replace(/[ _-]/g, '').toLowerCase();
const belongs = (task: AgentTask, lane: string) => lane === 'Done'
  ? ['done', 'configured'].includes(normalizedStatus(task.status))
  : lane === 'Todos'
    ? ['todo', 'todos'].includes(normalizedStatus(task.status))
    : lane === 'InProgress'
      ? ['inprogress', 'waitingforinput'].includes(normalizedStatus(task.status))
      : normalizedStatus(task.status) === normalizedStatus(lane);
const displayDate = (value: unknown) => {
  const date = new Date(String(value ?? ''));
  return Number.isNaN(date.getTime()) ? '—' : localizeFormatDateTime(date);
};

export function TasksPage({ isActive = true }: { isActive?: boolean }) {
  useLocalization();
  const queryClient = useQueryClient();
  const confirm = useConfirmation();
  const scope = useScopedUser();
  const markdownNavigation = useMarkdownNavigation();
  const mobileHeader = useMobilePageHeader();
  const [agentFilter, setAgentFilter] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search.trim().toLowerCase());
  const draggedTask = useRef<{ taskId: string; userId: string } | null>(null);
  const dragDepth = useRef(0);
  const dispatchingTaskId = useRef('');
  const [dropActive, setDropActive] = useState(false);
  const [editorOpened, editor] = useDisclosure(false);
  const [editing, setEditing] = useState<AgentTask | null>(null);
  const [selected, setSelected] = useState<AgentTask | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [taskEditorMode, setTaskEditorMode] = useState<MarkdownEditorMode>('visual');
  const [agentId, setAgentId] = useState('');
  const tasksQuery = useQuery({
    queryKey: queryKeys.tasks(scope.userId, agentFilter),
    queryFn: () => api.listTasks({ userId: scope.userId, agentId: agentFilter ?? undefined }),
    enabled: Boolean(scope.userId) && isActive,
    refetchInterval: 5_000,
  });
  const usageQuery = useQuery({ queryKey: queryKeys.usage, queryFn: api.usageLimit, refetchInterval: 45_000 });
  const catalogQuery = useQuery({ queryKey: queryKeys.invocationCatalog(agentId), queryFn: () => api.invocationCatalog(agentId), enabled: Boolean(agentId) });
  const fallbackSkillsQuery = useQuery({ queryKey: queryKeys.skills, queryFn: api.listSkills, enabled: Boolean(agentId) && catalogQuery.isError });
  const fallbackWorkflowsQuery = useQuery({ queryKey: queryKeys.workflows, queryFn: api.listWorkflows, enabled: Boolean(agentId) && catalogQuery.isError });
  const usage = usageQuery.data as UsageLimitStatus | undefined;
  const blocked = Boolean(usage?.blocked ?? usage?.isBlocked);
  const tasks = asList<AgentTask>(tasksQuery.data, 'tasks', 'items').filter((task) => {
    if (!deferredSearch) return true;
    const agent = scope.agents.find((item) => idOf(item, 'agentId', 'id') === task.agentId);
    return [task.title, task.description, labelOf(agent ?? {}, String(task.agentId ?? ''))]
      .some((value) => String(value ?? '').toLowerCase().includes(deferredSearch));
  });
  const agentOptions = scope.agents.map((agent) => ({ value: idOf(agent, 'agentId', 'id') ?? '', label: labelOf(agent) }));
  useEffect(() => {
    if (scope.isLoading) return;
    const eligibleAgentIds = new Set(agentOptions.map((option) => option.value));
    if (agentFilter && !eligibleAgentIds.has(agentFilter)) setAgentFilter(null);
    if (agentId && !eligibleAgentIds.has(agentId)) setAgentId('');
  }, [agentFilter, agentId, agentOptions, scope.isLoading]);
  const catalogSkillEntries = asList<Record<string, unknown>>(catalogQuery.data, 'skills', 'Skills');
  const catalogWorkflowEntries = asList<Record<string, unknown>>(catalogQuery.data, 'workflows', 'Workflows');
  const catalogSkills = catalogSkillEntries.length ? catalogSkillEntries : asList<Record<string, unknown>>(fallbackSkillsQuery.data, 'skills', 'items');
  const catalogWorkflows = catalogWorkflowEntries.length ? catalogWorkflowEntries : asList<Record<string, unknown>>(fallbackWorkflowsQuery.data, 'templates', 'workflows', 'items');
  const insertInvocation = (command: string) => setDescription((value) => `${command} ${value.replace(/^\s*\/(?:workflow\s+\S+|[^\s]+)\s*/i, '')}`);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['tasks'] });
  const save = useMutation({
    mutationFn: () => {
      const body = { agentId, title: title.trim(), description: description.trim() };
      const taskId = editing ? idOf(editing, 'taskId', 'id') : undefined;
      return taskId ? api.updateTask(taskId, { userId: scope.userId, body }) : api.createTask({ userId: scope.userId, body });
    },
    onSuccess: async () => { await invalidate(); editor.close(); },
    onError: (error) => notifications.show({ color: 'red', get title() { return t("Task could not be saved"); }, message: errorOf(error).message }),
  });
  const dispatch = useMutation({
    mutationFn: (taskId: string) => api.dispatchTask(taskId, scope.userId),
    onSuccess: async () => { await invalidate(); notifications.show({ color: 'orange', get message() { return t("Task dispatched to Todos."); } }); },
    onError: (error) => notifications.show({ color: 'red', get title() { return t("Dispatch failed"); }, message: errorOf(error).message }),
    onSettled: () => { dispatchingTaskId.current = ''; },
  });
  const remove = useMutation({
    mutationFn: (taskId: string) => api.deleteTask(taskId, scope.userId),
    onSuccess: async () => { setSelected(null); await invalidate(); },
    onError: (error) => notifications.show({ color: 'red', get title() { return t("Delete failed"); }, message: errorOf(error).message }),
  });

  const openEditor = (task?: AgentTask) => {
    setEditing(task ?? null);
    setTitle(String(task?.title ?? ''));
    setDescription(String(task?.description ?? ''));
    setTaskEditorMode('visual');
    setAgentId(String(task?.agentId ?? agentFilter ?? agentOptions[0]?.value ?? ''));
    editor.open();
  };
  const deleteTask = async (task: AgentTask) => {
    const taskId = idOf(task, 'taskId', 'id');
    if (!taskId || !await confirm({ get title() { return t("Delete task?"); }, message: t("Delete “{arg0}”? This cannot be undone.", { arg0: String(task.title ?? 'this task') }) })) return;
    remove.mutate(taskId);
  };
  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current = 0;
    setDropActive(false);
    const taskId = readTaskDragPayload(event.dataTransfer, draggedTask.current?.taskId);
    const originalScope = draggedTask.current?.userId ?? scope.userId;
    const task = tasks.find((item) => idOf(item, 'taskId', 'id') === taskId);
    draggedTask.current = null;
    if (!task || normalizedStatus(task.status) !== 'backlog' || blocked || dispatch.isPending || dispatchingTaskId.current || originalScope !== scope.userId) return;
    dispatchingTaskId.current = taskId;
    dispatch.mutate(taskId);
  };

  return <div className="page tasks-page">
    <PageHeader title={t("Tasks")} actions={<NewItemButton label={t("New task")} disabled={blocked || !scope.userId || scope.agents.length === 0} onClick={() => openEditor()} />} />
    <Card className="glass-panel tasks-toolbar-card" padding="lg">
      <div className="tasks-toolbar">
        {scope.isAdmin && <Select searchable clearable label={t("Current user")} description={t("Select the user scope for the task board.")} data={scope.users.map((user) => ({ value: user.userId, label: user.displayName || user.email }))} value={scope.userId || null} onChange={(value) => { scope.setUserId(value ?? scope.currentUserId); setAgentFilter(null); }} />}
        <Select searchable clearable label={t("Agent filter")} placeholder={t("All agents")} data={agentOptions} value={agentFilter} onChange={setAgentFilter} />
        <TextInput label={t("Search")} placeholder={t("Search task title, prompt, or agent")} leftSection={<IconSearch size={16} />} value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
        {!mobileHeader && <PageRefreshButton disabled={!scope.userId} loading={tasksQuery.isFetching} onClick={() => void tasksQuery.refetch()} />}
      </div>
      <Group gap="xs" mt="md">
        <Badge variant="light">{scope.currentUser?.displayName ?? scope.session?.email ?? scope.userId}</Badge>
        <Badge variant="outline">{scope.agents.length}  {t("assigned agents")}</Badge>
      </Group>
      <Text c="dimmed" size="sm" mt="md">{t("Moving a backlog card into Todos dispatches it immediately. Configuration-only runs close with completed tasks.")}</Text>
      {!scope.isLoading && scope.userId && scope.agents.length === 0 && <Alert color="orange" mt="md">{t("The selected user has no assigned user agents.")}</Alert>}
      {scope.error && <Alert color="red" mt="md">{errorOf(scope.error).message}</Alert>}
    </Card>

    {tasksQuery.error && <ErrorState error={tasksQuery.error} retry={() => void tasksQuery.refetch()} />}
    {(tasksQuery.isLoading || scope.isLoading) && <Group justify="center" py="xl"><Loader /></Group>}
    {!tasksQuery.error && !tasksQuery.isLoading && <div className="tasks-board">
      {columns.map((column) => {
        const laneTasks = tasks.filter((task) => belongs(task, column.status)).sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
        const acceptsDrop = column.status === 'Todos';
        return <Card key={column.status} className={`glass-panel task-column${acceptsDrop && dropActive ? ' is-drop-target' : ''}`} padding="lg"
          data-testid={acceptsDrop ? 'todos-drop-target' : undefined}
          onDragEnter={(event) => { if (!acceptsDrop) return; event.preventDefault(); dragDepth.current += 1; setDropActive(true); }}
          onDragOver={(event) => { if (!acceptsDrop) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDropActive(true); }}
          onDragLeave={(event) => { if (!acceptsDrop) return; event.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDropActive(false); }}
          onDrop={acceptsDrop ? handleDrop : undefined}>
          <Group justify="space-between" align="start"><div><Group gap="xs"><Text fw={700} size="lg">{column.title}</Text><Badge color={column.color}>{laneTasks.length}</Badge></Group><Text c="dimmed" size="sm" mt={4}>{column.description}</Text></div>{column.status === 'InProgress' && <IconClock size={18} />}</Group>
          <Stack mt="lg" className="task-column-stack">
            {!laneTasks.length && <div className="task-empty"><Text c="dimmed">{column.status === 'Todos' ? t("Drop backlog cards here to start them.") : t("No tasks in this lane.")}</Text></div>}
            {laneTasks.map((task) => {
              const taskId = idOf(task, 'taskId', 'id') ?? '';
              const backlog = normalizedStatus(task.status) === 'backlog';
              const waitingForInput = normalizedStatus(task.status) === 'waitingforinput';
              const agent = scope.agents.find((item) => idOf(item, 'agentId', 'id') === task.agentId);
              return <Card key={taskId} withBorder className={`task-card${backlog ? ' is-draggable' : ''}${waitingForInput ? ' is-waiting-for-input' : ''}`} draggable={backlog && !blocked}
                onDragStart={(event) => { writeTaskDragPayload(event.dataTransfer, taskId); draggedTask.current = { taskId, userId: scope.userId }; }} onDragEnd={() => { draggedTask.current = null; dragDepth.current = 0; setDropActive(false); }} onClick={() => setSelected(task)}>
                <Group justify="space-between" align="start" wrap="nowrap"><div><Text fw={700}>{task.title || t("Untitled task")}</Text><Text c="dimmed" size="sm">{labelOf(agent ?? {}, String(task.agentId ?? t("Unknown agent")))}</Text></div><Badge color={waitingForInput ? 'yellow' : normalizedStatus(task.status) === 'configured' ? 'cyan' : column.color}>{waitingForInput ? t("Waiting for input") : normalizedStatus(task.status) === 'configured' ? t("Configured") : column.title}</Badge></Group>
                <Text size="sm" mt="md" lineClamp={4}>{task.description || t("No task prompt.")}</Text>
                {task.failureReason && <Tooltip label={task.failureReason}><Badge mt="sm" color="red" leftSection={<IconAlertTriangle size={12} />}>{t("Failure details")}</Badge></Tooltip>}
              </Card>;
            })}
          </Stack>
        </Card>;
      })}
    </div>}

    <Modal opened={editorOpened} onClose={editor.close} title={editing ? t("Edit backlog task") : t("Create backlog task")} size="xl" centered closeButtonProps={{ 'aria-label': t("Close task editor") }}>
      <Stack><Select searchable label={t("Agent")} required data={agentOptions} value={agentId || null} onChange={(value) => setAgentId(value ?? '')} /><TextInput label={t("Title")} required value={title} onChange={(event) => setTitle(event.currentTarget.value)} /><Stack gap="xs"><Group justify="space-between"><Text size="sm" fw={500}>{t("Task prompt")} <Text component="span" c="red">*</Text></Text><Group gap="xs"><Menu><Menu.Target><IconAction label={t("Insert skill")} variant="light"><IconSparkles size={16} /></IconAction></Menu.Target><Menu.Dropdown>{catalogSkills.map((skill) => <Menu.Item key={String(skill.name)} onClick={() => insertInvocation(`/${String(skill.name)}`)}>{String(skill.name)}</Menu.Item>)}{!catalogSkills.length && <Menu.Item disabled>{t("No compatible skills")}</Menu.Item>}</Menu.Dropdown></Menu><Menu><Menu.Target><IconAction label={t("Insert workflow")} variant="light"><IconHierarchy3 size={16} /></IconAction></Menu.Target><Menu.Dropdown>{catalogWorkflows.map((workflow) => { const slug = String(workflow.shortName ?? workflow.ShortName ?? ''); return <Menu.Item key={slug} onClick={() => insertInvocation(`/workflow ${slug}`)}>{String(workflow.name ?? workflow.Name ?? slug)}</Menu.Item>; })}{!catalogWorkflows.length && <Menu.Item disabled>{t("No compatible workflows")}</Menu.Item>}</Menu.Dropdown></Menu></Group></Group><MarkdownEditor enableVisualMode value={description} onChange={setDescription} mode={taskEditorMode} onModeChange={setTaskEditorMode} height="clamp(300px, 42vh, 440px)" editorLabel={t("Task prompt Markdown editor")} previewLabel={t("Task prompt Markdown preview")} placeholder={t("# Task prompt\\nDescribe what the agent should do…")} /></Stack><Group justify="space-between"><Text size="sm" c="dimmed">{t("Backlog cards remain editable until dispatch.")}</Text><BackendAction><Button loading={save.isPending} disabled={!agentId || !title.trim() || !description.trim()} onClick={() => save.mutate()}>{editing ? t("Save task") : t("Create task")}</Button></BackendAction></Group></Stack>
    </Modal>

    <Modal opened={Boolean(selected)} onClose={() => setSelected(null)} title={selected?.title ?? t("Task details")} size="xl" centered closeButtonProps={{ 'aria-label': t("Close task details") }}>
      {selected && <Stack><Group justify="space-between"><div><Text fw={700}>{selected.title}</Text><Text c="dimmed">{labelOf(scope.agents.find((agent) => idOf(agent, 'agentId', 'id') === selected.agentId) ?? {}, String(selected.agentId ?? ''))}</Text></div><Badge>{String(selected.status)}</Badge></Group><Text>{selected.description}</Text>{selected.resultSummary && ['done', 'configured', 'failed'].includes(normalizedStatus(selected.status)) && <Card withBorder><Text size="xs" tt="uppercase" fw={700} c="dimmed">{t("Result")}</Text><div className="task-result-markdown"><Markdown value={selected.resultSummary} {...markdownNavigation} /></div></Card>}{selected.configuredArtifacts && <Card withBorder><Text size="xs" tt="uppercase" fw={700} c="dimmed">{t("Configured artifacts")}</Text><Text component="pre" size="xs" style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(selected.configuredArtifacts, null, 2)}</Text></Card>}{selected.failureReason && <Alert color="red" title={t("Failure")}><Markdown value={selected.failureReason} {...markdownNavigation} /></Alert>}<Group gap="lg"><Text size="xs" c="dimmed">{t("Created")} {displayDate(selected.createdAt)}</Text>{selected.startedAt && <Text size="xs" c="dimmed">{t("Started")} {displayDate(selected.startedAt)}</Text>}{selected.finishedAt && <Text size="xs" c="dimmed">{t("Finished")} {displayDate(selected.finishedAt)}</Text>}</Group><Group justify="space-between"><Group>{normalizedStatus(selected.status) === 'backlog' && <><IconAction label={t("Edit task")} size="sm" variant="light" onClick={() => { setSelected(null); openEditor(selected); }}><IconPencil size={14} /></IconAction><BackendAction><IconAction label={t("Move task to Todos")} size="sm" disabled={blocked || dispatch.isPending} onClick={() => { const id = idOf(selected, 'taskId', 'id'); if (id) dispatch.mutate(id); setSelected(null); }}><IconArrowRight size={14} /></IconAction></BackendAction></>}{scope.isAdmin && selected.runId && <Button component={Link} to={`/operations?runId=${encodeURIComponent(selected.runId)}`} size="xs" variant="light">{t("Run details")}</Button>}</Group>{['done', 'configured', 'failed'].includes(normalizedStatus(selected.status)) && <BackendAction><IconAction label={t("Delete task")} color="red" loading={remove.isPending} onClick={() => void deleteTask(selected)}><IconTrash size={16} /></IconAction></BackendAction>}</Group></Stack>}
    </Modal>
  </div>;
}
