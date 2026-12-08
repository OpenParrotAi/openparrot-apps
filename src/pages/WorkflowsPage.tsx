import { enumLabel } from '../localization/translate';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from '../components/BackendAction';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, Modal, Select, SimpleGrid, Stack, Switch, Text, Textarea, TextInput, Title, Tooltip } from '@mantine/core';
import { IconDeviceFloppy, IconMinus, IconPencil, IconPlayerPlay, IconPlayerStop, IconPlus, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '../lib/notifications';
import { Link } from 'react-router-dom';
import { api } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { asList, asRecord, errorOf, idOf, labelOf, type Agent, type DeletionImpact, type UsageLimitStatus, type WorkflowRun, type WorkflowTemplate } from '../types';
import { createWorkflowDraft, effectiveWorkflowOutputNodeIds, nextWorkflowNodeName, serializeWorkflowDraft, validateWorkflowDraft, workflowCanvasLayout, workflowConnectorGeometry, workflowDraftToPayload, workflowHasCycle, workflowNodeNameError, workflowTemplateToDraft, WORKFLOW_NODE_MIN_HEIGHT, WORKFLOW_NODE_WIDTH, type WorkflowNodeDraft } from '../lib/workflowEditor';
import { PageHeader } from '../components/PageHeader';
import { AgentAvatar } from '../components/AgentAvatar';
import { useConfirmation } from '../components/ConfirmationProvider';
import { useAuth } from '../auth/AuthContext';
import { IconAction } from '../components/IconAction';
import { PageRefreshButton } from '../components/PageRefreshButton';

const normalizedStatus = (value: unknown) => String(value ?? '').replace(/[ _-]/g, '').toLowerCase();
const workflowStatusLabel = (value: unknown) => normalizedStatus(value) === 'waitingforinput' ? t('Waiting for input') : enumLabel(String(value ?? 'Unknown'));
const workflowEditabilityOptions = [{ value: 'User', get label() { return t("Creator"); } }, { value: 'Global', get label() { return t("All users"); } }];
const workflowCanvasStyle = { '--op-workflow-canvas-height': 'max(520px, calc(100dvh - 160px))' } as CSSProperties;

function canEditWorkflow(workflow: Pick<WorkflowTemplate, 'ownerUserId' | 'availability' | 'editability'>, session: ReturnType<typeof useAuth>['session']) {
  if (session?.role?.toLowerCase() === 'admin') return true;
  if (!workflow.ownerUserId || workflow.ownerUserId === session?.userId) return true;
  return workflow.availability === 'Global' && workflow.editability === 'Global';
}
const workflowStatusColor = (value: unknown) => {
  const status = normalizedStatus(value);
  return status === 'failed' ? 'red' : status === 'cancelled' ? 'gray' : undefined;
};

interface WorkflowDragState {
  nodeId: string;
  offsetX: number;
  offsetY: number;
}

export function WorkflowsPage({ isActive = true }: { isActive?: boolean }) {
  useLocalization();
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const confirm = useConfirmation();
  const isAdmin = session?.role?.toLowerCase() === 'admin';
  const templatesQuery = useQuery({ queryKey: queryKeys.workflows, queryFn: api.listWorkflows });
  const agentsQuery = useQuery({ queryKey: queryKeys.agents, queryFn: api.listAgents });
  const usageQuery = useQuery({ queryKey: queryKeys.usage, queryFn: api.usageLimit, refetchInterval: 45_000 });
  const templates = asList<WorkflowTemplate>(templatesQuery.data, 'templates', 'Templates', 'workflows', 'Workflows', 'items', 'Items');
  const agents = asList<Agent>(agentsQuery.data, 'agents', 'Agents', 'items', 'Items').filter((agent) => !agent.kind || agent.kind === 'UserAgent');
  const ownerAgentIds = useMemo(() => new Set(agents.map((agent) => idOf(agent, 'agentId', 'id') ?? '')), [agents]);
  const blocked = Boolean((usageQuery.data as UsageLimitStatus | undefined)?.blocked ?? (usageQuery.data as UsageLimitStatus | undefined)?.isBlocked);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<ReturnType<typeof createWorkflowDraft> | null>(null);
  const [savedDraft, setSavedDraft] = useState('');
  const [hasStartedNewDraft, setHasStartedNewDraft] = useState(false);
  const [inspectorNode, setInspectorNode] = useState<WorkflowNodeDraft | null>(null);
  const [inspectorOriginalNodeId, setInspectorOriginalNodeId] = useState<string | null>(null);
  const [inspectorIsOutput, setInspectorIsOutput] = useState(false);
  const [inspectorOutputChanged, setInspectorOutputChanged] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [connectFromNodeId, setConnectFromNodeId] = useState<string | null>(null);
  const [dragState, setDragState] = useState<WorkflowDragState | null>(null);
  const [runInputOpened, setRunInputOpened] = useState(false);
  const [runInput, setRunInput] = useState('');
  const [checkingDelete, setCheckingDelete] = useState(false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const targetsQuery = useQuery({
    queryKey: queryKeys.delegationTargets(draft?.ownerAgentId),
    queryFn: () => api.delegationTargets(draft!.ownerAgentId),
    enabled: Boolean(draft?.ownerAgentId),
  });
  const targets = asList<Agent>(targetsQuery.data, 'targets', 'Targets', 'agents', 'Agents', 'items', 'Items');
  const allowedTargetIds = useMemo(
    () => targetsQuery.isSuccess ? new Set(targets.map((agent) => idOf(agent, 'agentId', 'id') ?? '')) : undefined,
    [targets, targetsQuery.isSuccess],
  );
  const runsQuery = useQuery({
    queryKey: ['workflow-runs', selectedId],
    queryFn: () => api.listWorkflowRuns(selectedId!),
    enabled: isActive && Boolean(selectedId && draft && !draft.isNew),
    refetchInterval: (query) => query.state.status === 'error' ? false : 5_000,
  });
  const runs = asList<WorkflowRun>(runsQuery.data, 'runs', 'Runs', 'items', 'Items').slice(0, 3);
  const activeRun = runs.find((run) => ['running', 'pending', 'inprogress'].includes(normalizedStatus(run.status)));
  const editable = Boolean(draft?.isNew || (draft && canEditWorkflow(draft, session)));
  const dirty = Boolean(draft && serializeWorkflowDraft(draft) !== savedDraft);
  const outputNodeIds = draft ? effectiveWorkflowOutputNodeIds(draft) : [];
  const validation = validateWorkflowDraft(draft, ownerAgentIds, allowedTargetIds);
  const canvasLayout = useMemo(() => workflowCanvasLayout(draft?.nodes ?? []), [draft?.nodes]);
  const connectors = useMemo(() => (draft?.nodes ?? []).flatMap((target) => target.dependsOn.flatMap((sourceId) => {
    const source = draft?.nodes.find((candidate) => candidate.nodeId === sourceId);
    return source ? [{ source, target, geometry: workflowConnectorGeometry(source, target) }] : [];
  })), [draft?.nodes]);

  useEffect(() => {
    if (dirty) return;
    if (templates.length === 0) {
      if (!hasStartedNewDraft) {
        setDraft(null);
        setSavedDraft('');
      }
      setSelectedId(null);
      return;
    }
    if (hasStartedNewDraft && draft?.isNew && !selectedId) return;
    if (!selectedId || !templates.some((template) => idOf(template, 'templateId', 'id') === selectedId)) {
      const next = workflowTemplateToDraft(templates[0]!);
      setSelectedId(next.templateId);
      setDraft(next);
      setSavedDraft(serializeWorkflowDraft(next));
      setHasStartedNewDraft(false);
    }
  }, [dirty, draft?.isNew, hasStartedNewDraft, selectedId, templates]);

  useEffect(() => {
    if (!dragState) return undefined;
    const move = (event: PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const bounds = canvas.getBoundingClientRect();
      const x = Math.max(WORKFLOW_NODE_WIDTH / 2, event.clientX - bounds.left + canvas.scrollLeft - dragState.offsetX);
      const y = Math.max(WORKFLOW_NODE_MIN_HEIGHT / 2, event.clientY - bounds.top + canvas.scrollTop - dragState.offsetY);
      setDraft((current) => current ? {
        ...current,
        nodes: current.nodes.map((node) => node.nodeId === dragState.nodeId ? { ...node, position: { x, y } } : node),
      } : current);
    };
    const stopDragging = () => setDragState(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stopDragging);
    window.addEventListener('pointercancel', stopDragging);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stopDragging);
      window.removeEventListener('pointercancel', stopDragging);
    };
  }, [dragState]);

  const chooseTemplate = (template: WorkflowTemplate) => {
    if (dirty && !window.confirm(t("Discard unsaved workflow changes?"))) return;
    const next = workflowTemplateToDraft(template);
    setSelectedId(next.templateId);
    setDraft(next);
    setSavedDraft(serializeWorkflowDraft(next));
    setHasStartedNewDraft(false);
    setInspectorNode(null);
    setInspectorOriginalNodeId(null);
    setSelectedNodeId(null);
    setConnectFromNodeId(null);
  };

  const createNewTemplate = () => {
    if (dirty && !window.confirm(t("Discard unsaved workflow changes?"))) return;
    const next = createWorkflowDraft(idOf(agents[0] ?? {}, 'agentId', 'id') ?? '');
    setSelectedId(null);
    setDraft(next);
    setSavedDraft(serializeWorkflowDraft(next));
    setHasStartedNewDraft(true);
    setInspectorNode(null);
    setInspectorOriginalNodeId(null);
    setSelectedNodeId(null);
    setConnectFromNodeId(null);
  };

  const addNode = () => {
    if (!draft || !editable || targets.length === 0) return;
    const nextIndex = draft.nodes.length;
    const node: WorkflowNodeDraft = {
      nodeId: nextWorkflowNodeName(draft.nodes),
      targetAgentId: idOf(targets[0]!, 'agentId', 'id') ?? '',
      task: '',
      dependsOn: [],
      continueOnFailure: false,
      includeConversationHistory: false,
      position: { x: 160 + (nextIndex % 4) * 220, y: 120 + Math.floor(nextIndex / 4) * 160 },
    };
    setDraft({ ...draft, nodes: [...draft.nodes, node] });
    setSelectedNodeId(node.nodeId);
    setConnectFromNodeId(null);
    setInspectorNode({ ...node, dependsOn: [], position: { ...node.position } });
    setInspectorOriginalNodeId(node.nodeId);
    setInspectorIsOutput(true);
    setInspectorOutputChanged(false);
  };

  const openNodeInspector = (nodeId: string) => {
    if (!editable) return;
    const node = draft?.nodes.find((candidate) => candidate.nodeId === nodeId);
    if (!node) return;
    setInspectorNode({ ...node, dependsOn: [...node.dependsOn], position: { ...node.position } });
    setInspectorOriginalNodeId(node.nodeId);
    setInspectorIsOutput(draft ? effectiveWorkflowOutputNodeIds(draft).includes(nodeId) : false);
    setInspectorOutputChanged(false);
  };

  const saveNodeInspector = () => {
    if (!editable || !inspectorNode || !inspectorOriginalNodeId || !draft) return;
    if (workflowNodeNameError(inspectorNode.nodeId, draft.nodes, inspectorOriginalNodeId)) return;
    const originalNodeId = inspectorOriginalNodeId;
    const renamedNodeId = inspectorNode.nodeId;
    setDraft((current) => {
      if (!current) return current;
      let nextOutputNodeIds: string[] | null = null;
      if (current.outputNodeIds !== null || inspectorOutputChanged) {
        const currentOutputs = effectiveWorkflowOutputNodeIds(current)
          .map((nodeId) => nodeId === originalNodeId ? renamedNodeId : nodeId)
          .filter((nodeId) => nodeId !== renamedNodeId || inspectorIsOutput);
        if (inspectorIsOutput && !currentOutputs.includes(renamedNodeId)) currentOutputs.push(renamedNodeId);
        nextOutputNodeIds = currentOutputs;
      }
      return {
        ...current,
        outputNodeIds: nextOutputNodeIds,
        nodes: current.nodes.map((node) => {
          const renamedNode = node.nodeId === originalNodeId ? inspectorNode : node;
          return {
            ...renamedNode,
            dependsOn: renamedNode.dependsOn.map((dependency) => dependency === originalNodeId ? renamedNodeId : dependency),
          };
        }),
      };
    });
    if (selectedNodeId === originalNodeId) setSelectedNodeId(renamedNodeId);
    if (connectFromNodeId === originalNodeId) setConnectFromNodeId(renamedNodeId);
    setInspectorNode(null);
    setInspectorOriginalNodeId(null);
  };

  const removeNode = (nodeId: string) => {
    if (!editable) return;
    setDraft((current) => current ? {
      ...current,
      outputNodeIds: current.outputNodeIds?.filter((outputNodeId) => outputNodeId !== nodeId) ?? null,
      nodes: current.nodes.filter((node) => node.nodeId !== nodeId).map((node) => ({
        ...node,
        dependsOn: node.dependsOn.filter((dependency) => dependency !== nodeId),
      })),
    } : current);
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
    if (connectFromNodeId === nodeId) setConnectFromNodeId(null);
  };

  const connectNodes = (sourceId: string, targetId: string) => {
    if (!draft || !editable) return;
    if (sourceId === targetId) {
      notifications.show({ color: 'red', get message() { return t("A node cannot connect to itself."); } });
      return;
    }
    const source = draft.nodes.find((node) => node.nodeId === sourceId);
    const target = draft.nodes.find((node) => node.nodeId === targetId);
    if (!source || !target) return;
    if (allowedTargetIds && [source, target].some((node) => node.targetAgentId === draft.ownerAgentId || !allowedTargetIds.has(node.targetAgentId))) {
      notifications.show({ color: 'red', get message() { return t("Resolve stale delegation targets before connecting these nodes."); } });
      return;
    }
    if (target.dependsOn.includes(sourceId)) {
      notifications.show({ color: 'orange', get message() { return t("These nodes are already connected."); } });
      return;
    }
    const candidate = draft.nodes.map((node) => node.nodeId === targetId ? {
      ...node,
      dependsOn: [...node.dependsOn, sourceId],
    } : node);
    if (workflowHasCycle(candidate)) {
      notifications.show({ color: 'red', get message() { return t("This connection would create a cycle."); } });
      return;
    }
    setDraft({ ...draft, nodes: candidate });
  };

  const disconnectNodes = (sourceId: string, targetId: string) => {
    if (!editable) return;
    setDraft((current) => current ? {
      ...current,
      nodes: current.nodes.map((node) => node.nodeId === targetId ? {
        ...node,
        dependsOn: node.dependsOn.filter((dependency) => dependency !== sourceId),
      } : node),
    } : current);
  };

  const handleNodeClick = (nodeId: string) => {
    if (connectFromNodeId) {
      connectNodes(connectFromNodeId, nodeId);
      setConnectFromNodeId(null);
    }
    setSelectedNodeId(nodeId);
  };

  const startNodeDrag = (nodeId: string, event: React.PointerEvent<HTMLDivElement>) => {
    if (!editable || event.button !== 0 || !canvasRef.current || (event.target as HTMLElement).closest('button')) return;
    const node = draft?.nodes.find((candidate) => candidate.nodeId === nodeId);
    if (!node) return;
    const bounds = canvasRef.current.getBoundingClientRect();
    event.preventDefault();
    setDragState({
      nodeId,
      offsetX: event.clientX - bounds.left + canvasRef.current.scrollLeft - node.position.x,
      offsetY: event.clientY - bounds.top + canvasRef.current.scrollTop - node.position.y,
    });
  };

  const save = useMutation({
    mutationFn: () => {
      if (!draft || !editable) throw new Error(t("You do not have permission to edit this workflow."));
      const errors = validateWorkflowDraft(draft, ownerAgentIds, allowedTargetIds);
      if (errors.length) throw new Error(errors[0]);
      return api.saveWorkflow({ templateId: draft.templateId, body: workflowDraftToPayload(draft) });
    },
    onSuccess: async (result) => {
      const saved = workflowTemplateToDraft(asRecord(result) as WorkflowTemplate);
      const next = saved.templateId ? saved : { ...saved, templateId: draft!.templateId };
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.workflows }),
        queryClient.invalidateQueries({ queryKey: queryKeys.invocationCatalog() }),
      ]);
      setSelectedId(next.templateId);
      setDraft(next);
      setSavedDraft(serializeWorkflowDraft(next));
      setHasStartedNewDraft(false);
      notifications.show({ color: 'teal', get title() { return t("Workflow saved"); }, message: t("Saved {arg0}.", { arg0: next.name }) });
    },
    onError: (error) => notifications.show({ color: 'red', get title() { return t("Workflow could not be saved"); }, message: errorOf(error).message }),
  });
  const run = useMutation({ mutationFn: () => api.runWorkflow(draft!.templateId, runInput || undefined, draft!.ownerAgentId), onSuccess: async () => { setRunInputOpened(false); setRunInput(''); await runsQuery.refetch(); notifications.show({ color: 'teal', get message() { return t("Workflow started."); } }); }, onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  const stop = useMutation({ mutationFn: () => api.stopWorkflowRun(draft!.templateId, idOf(activeRun!, 'planId', 'id')!), onSuccess: () => runsQuery.refetch(), onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  const remove = useMutation({ mutationFn: (workflowId: string) => api.deleteWorkflow(workflowId), onSuccess: async () => { setDraft(null); setSelectedId(null); setSavedDraft(''); setHasStartedNewDraft(false); await Promise.all([queryClient.invalidateQueries({ queryKey: queryKeys.workflows }), queryClient.invalidateQueries({ queryKey: queryKeys.invocationCatalog() })]); }, onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  const deleteWorkflow = async () => {
    if (!draft || draft.isNew || !editable) return;
    const workflowId = draft.templateId;
    setCheckingDelete(true);
    let impact: DeletionImpact | undefined;
    let impactError = false;
    try {
      impact = await api.workflowDeletionImpact(workflowId);
    } catch {
      impactError = true;
    }
    const confirmed = await confirm({
      get title() { return t("Delete workflow?"); },
      message: t("Delete “{arg0}” and its reusable template? This cannot be undone.", { arg0: draft.name }),
      impact,
      impactError,
      impactConsequence: 'Referenced jobs will remain configured but cannot run this workflow. Shared users will lose access.',
    });
    setCheckingDelete(false);
    if (confirmed) remove.mutate(workflowId);
  };

  const inspectorTargetOptions = targets.map((agent) => ({ value: idOf(agent, 'agentId', 'id') ?? '', label: labelOf(agent) }));
  if (inspectorNode?.targetAgentId && !inspectorTargetOptions.some((option) => option.value === inspectorNode.targetAgentId)) {
    inspectorTargetOptions.push({ value: inspectorNode.targetAgentId, label: t("{arg0} (not in allowlist)", { arg0: inspectorNode.targetAgentId }) });
  }
  const inspectorNameError = inspectorNode && draft
    ? workflowNodeNameError(inspectorNode.nodeId, draft.nodes, inspectorOriginalNodeId ?? undefined)
    : null;
  const closeNodeInspector = () => {
    setInspectorNode(null);
    setInspectorOriginalNodeId(null);
  };

  return <div className="page workflows-page">
    <PageHeader title={t("Workflows")} actions={<Group><Button component={Link} to="/workflows/results" variant="light">{t("Results")}</Button><PageRefreshButton loading={templatesQuery.isFetching || runsQuery.isFetching || agentsQuery.isFetching || usageQuery.isFetching} onClick={() => { void templatesQuery.refetch(); void runsQuery.refetch(); void agentsQuery.refetch(); void usageQuery.refetch(); }} /></Group>} />
    {(templatesQuery.isLoading || agentsQuery.isLoading) && <Group justify="center" py="xl"><Loader /></Group>}
    {templatesQuery.isError && <Alert color="red">{errorOf(templatesQuery.error).message}</Alert>}
    {agentsQuery.isError && <Alert color="red" title={t("Failed to load agents")}>{errorOf(agentsQuery.error).message}</Alert>}
    {agentsQuery.isSuccess && !agents.length && <Alert color="orange">{t("Assign a user agent to your user, then refresh this page to create a workflow.")}</Alert>}
    {blocked && <Alert color="orange">{t("Your usage limit has been reached. Workflow creation is currently unavailable.")}</Alert>}
    <div className="workflow-detail-layout">
      <Card className="glass-panel workflow-sidebar" padding="lg"><Stack><Group justify="space-between"><Title order={3}>{t("Workflows")}</Title><IconAction label={t("New workflow")} size="sm" disabled={blocked || !agents.length} onClick={createNewTemplate}><IconPlus size={15} /></IconAction></Group>{!templates.length && <Text c="dimmed">{t("No workflows yet.")}</Text>}{templates.map((template) => { const id = idOf(template, 'templateId', 'id') ?? ''; return <button type="button" key={id} className={`workflow-list-item${id === selectedId ? ' is-active' : ''}`} onClick={() => chooseTemplate(template)}><Group justify="space-between" wrap="nowrap"><div><Text fw={700} ta="left">{String(template.name ?? '')}</Text><Text size="sm" c="dimmed" lineClamp={2} ta="left">{String(template.description ?? t("No description."))}</Text><Text size="xs" c="dimmed" ta="left">{t("Owner:")} {labelOf(agents.find((agent) => idOf(agent, 'agentId', 'id') === template.ownerAgentId) ?? {}, String(template.ownerAgentId ?? 'Unknown'))}</Text></div><Badge variant="light">{template.nodes?.length ?? 0}</Badge></Group></button>; })}</Stack></Card>
      <Card className="glass-panel workflow-editor" padding="lg">{!draft ? <Stack align="center" py="xl"><Text fw={700}>{t("Select or create a workflow")}</Text><Text c="dimmed">{t("The workflow detail editor will remain mounted here.")}</Text></Stack> : <Stack gap="lg">
        <Group justify="space-between" align="start"><div><Title order={3}>{draft.isNew ? t("New workflow") : draft.name}</Title><Text c="dimmed" size="sm">{editable ? t("Drag nodes, connect dependencies, and mark the final result node.") : t("You can view this workflow, but only its creator can edit it.")}</Text></div><Group><IconAction label={t("Add node")} size="sm" variant="light" onClick={addNode} disabled={!editable || !draft.ownerAgentId || targetsQuery.isLoading || !targets.length}><IconPlus size={15} /></IconAction><BackendAction><IconAction label={t("Save workflow")} size="sm" loading={save.isPending} disabled={!editable || blocked || validation.length > 0 || !dirty} onClick={() => save.mutate()}><IconDeviceFloppy size={15} /></IconAction></BackendAction><IconAction label={t("Run workflow")} size="sm" disabled={blocked || draft.isNew || dirty || validation.length > 0 || run.isPending || Boolean(activeRun)} onClick={() => setRunInputOpened(true)}><IconPlayerPlay size={15} /></IconAction><BackendAction><IconAction label={t("Stop workflow")} size="sm" color="orange" variant="light" disabled={!activeRun || stop.isPending} onClick={() => stop.mutate()}><IconPlayerStop size={15} /></IconAction></BackendAction>{!draft.isNew && editable && <BackendAction><IconAction label={t("Delete workflow")} color="red" variant="light" loading={remove.isPending || checkingDelete} onClick={() => void deleteWorkflow()}><IconTrash size={16} /></IconAction></BackendAction>}</Group></Group>
        <SimpleGrid cols={{ base: 1, sm: 2 }}><TextInput label={t("Name")} disabled={!editable} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.currentTarget.value })} /><TextInput label={t("Command slug")} disabled={!editable} description={t("Used as /workflow slug")} value={draft.shortName} onChange={(event) => setDraft({ ...draft, shortName: event.currentTarget.value })} /><Select searchable label={t("Owner agent")} disabled={!editable} data={agents.map((agent) => ({ value: idOf(agent, 'agentId', 'id') ?? '', label: labelOf(agent) }))} value={draft.ownerAgentId || null} onChange={(value) => setDraft({ ...draft, ownerAgentId: value ?? '' })} /><Select label={t("Availability")} disabled={!editable} data={['User', 'Global'].map((value) => ({ value, label: enumLabel(value) }))} value={draft.availability} onChange={(value) => setDraft({ ...draft, availability: value === 'Global' ? 'Global' : 'User' })} /><Select label={t("Editability")} disabled={!editable} data={workflowEditabilityOptions} value={draft.editability} onChange={(value) => setDraft({ ...draft, editability: value === 'Global' ? 'Global' : 'User' })} /></SimpleGrid>
        <Textarea label={t("Description")} disabled={!editable} minRows={2} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.currentTarget.value })} />
        {draft.ownerAgentId && targetsQuery.isSuccess && !targets.length && <Alert color="orange">{t("No other agent is approved for delegation by the selected owner agent. Add at least one other agent to its delegation allowlist or choose a different owner agent.")}</Alert>}
        {validation.length > 0 && <Alert color="orange" title={t("Fix workflow validation before saving")}>{validation.map((message) => <Text size="sm" key={message}>{message}</Text>)}</Alert>}
        <div
          ref={canvasRef}
          className="workflow-canvas-shell"
          data-testid="workflow-canvas"
          style={workflowCanvasStyle}
          onClick={() => { setSelectedNodeId(null); setConnectFromNodeId(null); }}
        >
          <div className="workflow-canvas-stage" style={{ width: canvasLayout.stageWidth, height: canvasLayout.stageHeight }}>
            <div className="workflow-canvas-grid" />
            <svg className="workflow-canvas-svg" width={canvasLayout.stageWidth} height={canvasLayout.stageHeight} aria-hidden="true">
              <defs>
                <marker id="workflow-arrowhead" markerWidth="11" markerHeight="10" refX="9" refY="5" orient="auto" markerUnits="strokeWidth">
                  <path className="workflow-canvas-arrowhead" d="M 0 0 L 11 5 L 0 10 z" />
                </marker>
              </defs>
              {connectors.map(({ source, target, geometry }) => <path
                  key={`${source.nodeId}-${target.nodeId}`}
                  data-testid={`workflow-connector-${source.nodeId}-${target.nodeId}`}
                  d={geometry.path}
                  className="workflow-canvas-connector"
                  fill="none"
                  strokeWidth="2.75"
                  strokeLinecap="round"
                  markerEnd="url(#workflow-arrowhead)"
                />)}
            </svg>
            {connectors.map(({ source, target, geometry }) => <IconAction
              key={`remove-${source.nodeId}-${target.nodeId}`}
              label={t("Remove connection {arg0} to {arg1}", { arg0: source.nodeId, arg1: target.nodeId })}
              data-testid={`workflow-connector-remove-${source.nodeId}-${target.nodeId}`}
              className="workflow-connector-remove"
              color="red"
              radius="xl"
              size={26}
              style={{ left: geometry.midpoint.x, top: geometry.midpoint.y }}
              disabled={!editable}
              onClick={(event) => { event.stopPropagation(); disconnectNodes(source.nodeId, target.nodeId); }}
            ><IconMinus size={15} stroke={2.4} /></IconAction>)}
            {draft.nodes.map((node) => {
              const agent = [...targets, ...agents].find((candidate) => idOf(candidate, 'agentId', 'id') === node.targetAgentId);
              const agentLabel = labelOf(agent ?? {}, 'Unassigned');
              return <div
                key={node.nodeId}
                data-testid={`workflow-node-${node.nodeId}`}
                className={`workflow-canvas-node${selectedNodeId === node.nodeId ? ' is-selected' : ''}`}
                style={{ left: node.position.x, top: node.position.y }}
                onClick={(event) => { event.stopPropagation(); handleNodeClick(node.nodeId); }}
                onPointerDown={(event) => startNodeDrag(node.nodeId, event)}
              >
                <div className="workflow-canvas-node__body">
                  <Group justify="space-between" align="start" wrap="nowrap" gap="xs">
                    <Group gap="xs" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
                      <Tooltip label={agentLabel} withArrow withinPortal={false}><div className="workflow-node-avatar"><AgentAvatar agent={agent} size={32} /></div></Tooltip>
                      <Text fw={700} size="sm" lineClamp={1} className="workflow-canvas-node__title">{node.nodeId}</Text>
                    </Group>
                    <Group gap={5} wrap="nowrap">
                      <IconAction label={t("Edit node {arg0}", { arg0: node.nodeId })} disabled={!editable} className="workflow-node-action" size="md" radius="xl" variant="subtle" onClick={(event) => { event.stopPropagation(); openNodeInspector(node.nodeId); }}><IconPencil size={14} /></IconAction>
                      <IconAction label={t("Connect node {arg0}", { arg0: node.nodeId })} disabled={!editable} className={`workflow-node-action workflow-node-connect${connectFromNodeId === node.nodeId ? ' is-active' : ''}`} size="md" radius="xl" variant="subtle" onClick={(event) => { event.stopPropagation(); setConnectFromNodeId((current) => current === node.nodeId ? null : node.nodeId); setSelectedNodeId(node.nodeId); }}><IconPlus size={16} /></IconAction>
                    </Group>
                  </Group>
                  <Text size="xs" c="dimmed" lineClamp={1}>{agentLabel}</Text>
                  <Text size="sm" c={node.task.trim() ? undefined : 'dimmed'} lineClamp={4}>{node.task.trim() || t("No task defined yet.")}</Text>
                  <Group gap="xs">
                    {outputNodeIds.includes(node.nodeId) && <Badge color="teal" variant="light">{t("Output")}</Badge>}
                    {node.dependsOn.length > 0 && <Badge variant="outline">{node.dependsOn.length}  {t("deps")}</Badge>}
                    {node.continueOnFailure && <Badge color="orange" variant="light">{t("Continue on failure")}</Badge>}
                    {node.includeConversationHistory && <Badge color="blue" variant="light">{t("Uses history")}</Badge>}
                  </Group>
                </div>
              </div>;
            })}
          </div>
          {connectFromNodeId && <div className="workflow-connect-instruction" role="status"><Text size="sm">{t("Click another node to create the dependency.")}</Text></div>}
        </div>
        <Stack><Group justify="space-between"><Text fw={700}>{t("Recent runs")}</Text>{runsQuery.isFetching && <Loader size="xs" />}</Group>{runsQuery.isError && <Alert color="red" title={t("Recent runs unavailable")}><Stack gap="sm"><Text size="sm">{errorOf(runsQuery.error).message}</Text><Button size="xs" variant="light" onClick={() => void runsQuery.refetch()}>{t("Retry")}</Button></Stack></Alert>}{draft.isNew ? <Text c="dimmed">{t("Save this workflow before running it.")}</Text> : runsQuery.isSuccess && !runs.length ? <Text c="dimmed">{t("No runs yet.")}</Text> : null}{runs.map((workflowRun) => {
          const planId = idOf(workflowRun, 'planId', 'id') ?? '';
          return <Card key={planId} withBorder><Group justify="space-between"><div><Text fw={700}>{t("Run")} {planId.slice(0, 8)}</Text><Text size="xs" c="dimmed">{String(workflowRun.createdAt ?? '')}</Text></div><Group gap="xs"><Badge color={workflowStatusColor(workflowRun.status)}>{workflowStatusLabel(workflowRun.status)}</Badge>{planId && ['completed', 'failed', 'cancelled'].includes(normalizedStatus(workflowRun.status)) && <Button component={Link} to={`/workflows/results?${new URLSearchParams({ workflowPlan: planId, workflowPath: 'summary.md' })}`} size="compact-xs" variant="light">{t("Open result")}</Button>}{isAdmin && planId && <Button component={Link} to={`/operations?planId=${encodeURIComponent(planId)}`} size="compact-xs" variant="light">{t("Run details")}</Button>}</Group></Group>{Array.isArray(workflowRun.nodes) && <Group mt="sm">{workflowRun.nodes.map((node) => <Badge key={String(node.nodeId)} variant="outline">{String(node.nodeId)} · {workflowStatusLabel(node.status)}</Badge>)}</Group>}</Card>;
        })}</Stack>
      </Stack>}</Card>
    </div>
    <Modal opened={Boolean(inspectorNode)} onClose={closeNodeInspector} title={t("Workflow node")} size="lg" centered closeButtonProps={{ 'aria-label': t("Close node editor") }}>
      {inspectorNode && <Stack>
        <TextInput
          label={t("Node name")}
          description={t("Lowercase letters and digits separated by single hyphens.")}
          value={inspectorNode.nodeId}
          error={inspectorNameError}
          disabled={!editable}
          onChange={(event) => setInspectorNode({ ...inspectorNode, nodeId: event.currentTarget.value })}
        />
        <Text size="xs" c="dimmed">{t("Result folder:")} <code>{t("nodes/")}{inspectorNode.nodeId || t("{node-name}")}{t("/outputs")}</code></Text>
        <Select searchable label={t("Target agent")} disabled={!editable} data={inspectorTargetOptions} value={inspectorNode.targetAgentId || null} onChange={(value) => setInspectorNode({ ...inspectorNode, targetAgentId: value ?? '' })} />
        <Textarea label={t("Task")} disabled={!editable} minRows={6} value={inspectorNode.task} onChange={(event) => setInspectorNode({ ...inspectorNode, task: event.currentTarget.value })} />
        <Switch label={t("Workflow output node")} disabled={!editable} checked={inspectorIsOutput} onChange={(event) => { setInspectorIsOutput(event.currentTarget.checked); setInspectorOutputChanged(true); }} />
        <Switch label={t("Continue on failure")} disabled={!editable} checked={inspectorNode.continueOnFailure} onChange={(event) => setInspectorNode({ ...inspectorNode, continueOnFailure: event.currentTarget.checked })} />
        <Switch label={t("Include conversation history")} disabled={!editable} checked={inspectorNode.includeConversationHistory} onChange={(event) => setInspectorNode({ ...inspectorNode, includeConversationHistory: event.currentTarget.checked })} />
        <Text size="sm" c="dimmed">{t("Depends on:")} {inspectorNode.dependsOn.join(', ') || t("nothing")}</Text>
        <Group justify="space-between">
          {editable && <Button color="red" variant="light" leftSection={<IconTrash size={15} />} onClick={() => { removeNode(inspectorOriginalNodeId ?? inspectorNode.nodeId); closeNodeInspector(); }}>{t("Remove node")}</Button>}
          <Group><Button variant="subtle" onClick={closeNodeInspector}>{editable ? t("Cancel") : t("Close")}</Button>{editable && <Button disabled={Boolean(inspectorNameError)} onClick={saveNodeInspector}>{t("Done")}</Button>}</Group>
        </Group>
      </Stack>}
    </Modal>
    <Modal opened={runInputOpened} onClose={() => setRunInputOpened(false)} title={t("Run workflow")} centered><Stack><Textarea label={t("Workflow input")} description={t("Sent directly to root workflow nodes.")} minRows={4} value={runInput} onChange={(event) => setRunInput(event.currentTarget.value)} /><Group justify="flex-end"><Button variant="subtle" onClick={() => setRunInputOpened(false)}>{t("Cancel")}</Button><BackendAction><Button loading={run.isPending} onClick={() => run.mutate()}>{t("Start")}</Button></BackendAction></Group></Stack></Modal>
  </div>;
}
