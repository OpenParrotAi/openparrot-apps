import { t } from '../localization/translate';
import { asRecord, idOf, type JsonRecord, type WorkflowTemplate } from '../types';

export interface WorkflowNodeDraft {
  nodeId: string;
  targetAgentId: string;
  task: string;
  dependsOn: string[];
  continueOnFailure: boolean;
  includeConversationHistory: boolean;
  position: { x: number; y: number };
}

export interface WorkflowDraft {
  templateId: string;
  ownerUserId?: string;
  name: string;
  shortName?: string;
  availability?: 'User' | 'Global';
  editability?: 'User' | 'Global';
  description: string;
  ownerAgentId: string;
  outputNodeIds: string[] | null;
  nodes: WorkflowNodeDraft[];
  isNew: boolean;
}

export const WORKFLOW_NODE_WIDTH = 220;
export const WORKFLOW_NODE_MIN_HEIGHT = 184;
export const WORKFLOW_STAGE_PADDING = 88;
export const WORKFLOW_MIN_STAGE_WIDTH = 760;
export const WORKFLOW_MIN_STAGE_HEIGHT = 440;
export const WORKFLOW_NODE_NAME_MAX_LENGTH = 64;
export const WORKFLOW_NODE_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const WORKFLOW_NODE_NAME_FORMAT_ERROR = 'Use a 1-64 character lowercase slug with letters and digits separated by single hyphens.';
export const WORKFLOW_NODE_NAME_DUPLICATE_ERROR = 'Node names must be unique (case-insensitive).';

const arrayOf = (record: JsonRecord, camel: string, pascal: string) => {
  const value = record[camel] ?? record[pascal];
  return Array.isArray(value) ? value : [];
};
const stringOf = (record: JsonRecord, camel: string, pascal: string) => String(record[camel] ?? record[pascal] ?? '');
const booleanOf = (record: JsonRecord, camel: string, pascal: string) => Boolean(record[camel] ?? record[pascal]);
const coordinateOf = (value: unknown, fallback: number) => {
  const coordinate = Number(value);
  return Number.isFinite(coordinate) ? coordinate : fallback;
};

export function normalizeWorkflowNodePositions(nodes: WorkflowNodeDraft[]) {
  if (!nodes.length) return nodes;
  const minX = Math.min(...nodes.map((node) => node.position.x));
  const minY = Math.min(...nodes.map((node) => node.position.y));
  const allowedX = WORKFLOW_STAGE_PADDING + WORKFLOW_NODE_WIDTH / 2;
  const allowedY = WORKFLOW_STAGE_PADDING + WORKFLOW_NODE_MIN_HEIGHT / 2;
  const shiftX = Math.max(0, allowedX - minX);
  const shiftY = Math.max(0, allowedY - minY);
  if (!shiftX && !shiftY) return nodes;
  return nodes.map((node) => ({ ...node, position: { x: node.position.x + shiftX, y: node.position.y + shiftY } }));
}

export function workflowCanvasLayout(nodes: WorkflowNodeDraft[]) {
  if (!nodes.length) return { stageWidth: WORKFLOW_MIN_STAGE_WIDTH, stageHeight: WORKFLOW_MIN_STAGE_HEIGHT };
  const maxX = Math.max(...nodes.map((node) => node.position.x));
  const maxY = Math.max(...nodes.map((node) => node.position.y));
  return {
    stageWidth: Math.max(WORKFLOW_MIN_STAGE_WIDTH, Math.ceil(maxX + WORKFLOW_NODE_WIDTH / 2 + WORKFLOW_STAGE_PADDING)),
    stageHeight: Math.max(WORKFLOW_MIN_STAGE_HEIGHT, Math.ceil(maxY + WORKFLOW_NODE_MIN_HEIGHT / 2 + WORKFLOW_STAGE_PADDING)),
  };
}

export function workflowConnectorGeometry(from: WorkflowNodeDraft, to: WorkflowNodeDraft) {
  const startX = from.position.x + WORKFLOW_NODE_WIDTH / 2;
  const startY = from.position.y;
  const endX = to.position.x - WORKFLOW_NODE_WIDTH / 2;
  const endY = to.position.y;
  const delta = endX - startX;
  const direction = delta >= 0 ? 1 : -1;
  const control = Math.min(Math.max(Math.abs(delta) * .5, 42), 140);
  return {
    path: `M ${startX} ${startY} C ${startX + direction * control} ${startY}, ${endX - direction * control} ${endY}, ${endX} ${endY}`,
    midpoint: { x: (startX + endX) / 2, y: (startY + endY) / 2 },
  };
}

export const workflowConnectorPath = (from: WorkflowNodeDraft, to: WorkflowNodeDraft) => workflowConnectorGeometry(from, to).path;

export function isCanonicalWorkflowNodeName(nodeName: string) {
  const match = nodeName.match(WORKFLOW_NODE_NAME_PATTERN);
  return nodeName.length <= WORKFLOW_NODE_NAME_MAX_LENGTH && match?.[0] === nodeName;
}

export function workflowNodeNameError(nodeName: string, nodes: WorkflowNodeDraft[], originalNodeId?: string) {
  if (!isCanonicalWorkflowNodeName(nodeName)) return t(WORKFLOW_NODE_NAME_FORMAT_ERROR);
  if (nodes.some((node) => node.nodeId !== originalNodeId && node.nodeId.toLowerCase() === nodeName.toLowerCase())) {
    return t(WORKFLOW_NODE_NAME_DUPLICATE_ERROR);
  }
  return null;
}

export function nextWorkflowNodeName(nodes: WorkflowNodeDraft[]) {
  const names = new Set(nodes.map((node) => node.nodeId.toLowerCase()));
  let suffix = 1;
  while (names.has(`node-${suffix}`)) suffix++;
  return `node-${suffix}`;
}

export function createWorkflowDraft(defaultAgentId: string): WorkflowDraft {
  return {
    templateId: crypto.randomUUID(),
    ownerUserId: '',
    name: t("New workflow"),
    shortName: '',
    availability: 'User',
    editability: 'User',
    description: '',
    ownerAgentId: defaultAgentId,
    outputNodeIds: null,
    nodes: [],
    isNew: true,
  };
}

export function workflowTemplateToDraft(template: WorkflowTemplate): WorkflowDraft {
  const record = asRecord(template);
  const layouts = arrayOf(record, 'layout', 'Layout').map(asRecord);
  const nodes = normalizeWorkflowNodePositions(arrayOf(record, 'nodes', 'Nodes').map((raw, index) => {
    const node = asRecord(raw);
    const nodeId = idOf(node, 'nodeId', 'NodeId', 'id', 'Id') ?? crypto.randomUUID();
    const layout = layouts.find((candidate) => stringOf(candidate, 'nodeId', 'NodeId') === nodeId);
    const dependencies = node.dependsOn ?? node.DependsOn;
    return {
      nodeId,
      targetAgentId: stringOf(node, 'targetAgentId', 'TargetAgentId'),
      task: stringOf(node, 'task', 'Task'),
      dependsOn: Array.isArray(dependencies) ? [...new Set(dependencies.map(String).filter(Boolean))] : [],
      continueOnFailure: booleanOf(node, 'continueOnFailure', 'ContinueOnFailure'),
      includeConversationHistory: booleanOf(node, 'includeConversationHistory', 'IncludeConversationHistory'),
      position: {
        x: coordinateOf(layout?.x ?? layout?.X, 160 + (index % 4) * 220),
        y: coordinateOf(layout?.y ?? layout?.Y, 120 + Math.floor(index / 4) * 160),
      },
    } satisfies WorkflowNodeDraft;
  }));
  const rawOutputNodeIds = record.outputNodeIds ?? record.OutputNodeIds;
  const finalNodeId = record.finalNodeId ?? record.FinalNodeId;
  return {
    templateId: idOf(record, 'templateId', 'TemplateId', 'id', 'Id') ?? '',
    ownerUserId: stringOf(record, 'ownerUserId', 'OwnerUserId'),
    name: stringOf(record, 'name', 'Name'),
    shortName: stringOf(record, 'shortName', 'ShortName'),
    availability: stringOf(record, 'availability', 'Availability').toLowerCase() === 'global' ? 'Global' : 'User',
    editability: stringOf(record, 'editability', 'Editability').toLowerCase() === 'global' ? 'Global' : 'User',
    description: stringOf(record, 'description', 'Description'),
    ownerAgentId: stringOf(record, 'ownerAgentId', 'OwnerAgentId'),
    outputNodeIds: Array.isArray(rawOutputNodeIds)
      ? [...new Set(rawOutputNodeIds.map(String).filter(Boolean))]
      : finalNodeId == null ? null : [String(finalNodeId)],
    nodes,
    isNew: false,
  };
}

export function workflowDraftToPayload(draft: WorkflowDraft): JsonRecord {
  const outputNodeIds = effectiveWorkflowOutputNodeIds(draft);
  return {
    ownerAgentId: draft.ownerAgentId.trim(),
    name: draft.name.trim(),
    shortName: (draft.shortName ?? '').trim() || undefined,
    availability: draft.availability ?? 'User',
    editability: draft.editability ?? 'User',
    description: draft.description.trim(),
    outputNodeIds,
    nodes: draft.nodes.map((node) => ({
      nodeId: node.nodeId,
      targetAgentId: node.targetAgentId.trim(),
      task: node.task.trim(),
      dependsOn: node.dependsOn.length ? node.dependsOn : null,
      continueOnFailure: node.continueOnFailure,
      includeConversationHistory: node.includeConversationHistory,
    })),
    layout: draft.nodes.map((node) => ({ nodeId: node.nodeId, x: node.position.x, y: node.position.y })),
  };
}

export function workflowHasCycle(nodes: WorkflowNodeDraft[]) {
  const dependencies = new Map(nodes.map((node) => [node.nodeId, node.dependsOn]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (nodeId: string): boolean => {
    if (visiting.has(nodeId)) return true;
    if (visited.has(nodeId)) return false;
    visiting.add(nodeId);
    if ((dependencies.get(nodeId) ?? []).some(visit)) return true;
    visiting.delete(nodeId);
    visited.add(nodeId);
    return false;
  };
  return nodes.some((node) => visit(node.nodeId));
}

export function workflowSinkNodeIds(nodes: WorkflowNodeDraft[]) {
  const dependedOn = new Set(nodes.flatMap((node) => node.dependsOn));
  return nodes.filter((node) => !dependedOn.has(node.nodeId)).map((node) => node.nodeId);
}

export function effectiveWorkflowOutputNodeIds(draft: WorkflowDraft) {
  return draft.outputNodeIds ?? workflowSinkNodeIds(draft.nodes);
}

export function validateWorkflowDraft(
  draft: WorkflowDraft | null,
  availableOwnerAgentIds: Set<string>,
  allowedTargetIds?: Set<string>,
) {
  if (!draft) return [];
  const errors: string[] = [];
  const nodeIds = draft.nodes.map((node) => node.nodeId);
  const uniqueNodeIds = new Set(nodeIds);
  if (!draft.templateId.trim()) errors.push(t("Template ID is required."));
  if (!draft.name.trim()) errors.push(t("Name is required."));
  if (!draft.ownerAgentId.trim() || !availableOwnerAgentIds.has(draft.ownerAgentId)) errors.push(t("Select an assigned user agent as owner."));
  if (!draft.nodes.length) errors.push(t("Add at least one node before saving."));
  if (draft.nodes.some((node) => !isCanonicalWorkflowNodeName(node.nodeId))) errors.push(t(WORKFLOW_NODE_NAME_FORMAT_ERROR));
  if (new Set(nodeIds.map((nodeId) => nodeId.toLowerCase())).size !== nodeIds.length) errors.push(t(WORKFLOW_NODE_NAME_DUPLICATE_ERROR));
  if (draft.nodes.some((node) => !node.task.trim())) errors.push(t("Every node needs a task."));
  if (draft.nodes.some((node) => !node.targetAgentId.trim())) errors.push(t("Every node needs a target agent."));
  if (allowedTargetIds && draft.nodes.some((node) => node.targetAgentId === draft.ownerAgentId || !allowedTargetIds.has(node.targetAgentId))) {
    errors.push(t("Every target must be in the owner agent’s delegation allowlist."));
  }
  const outputNodeIds = effectiveWorkflowOutputNodeIds(draft);
  if (!outputNodeIds.length || new Set(outputNodeIds).size !== outputNodeIds.length || outputNodeIds.some((nodeId) => !uniqueNodeIds.has(nodeId))) {
    errors.push(t("Select at least one valid output node."));
  }
  if (draft.nodes.some((node) => node.dependsOn.some((dependency) => dependency === node.nodeId || !uniqueNodeIds.has(dependency)))) {
    errors.push(t("Dependencies must reference another existing node."));
  }
  if (workflowHasCycle(draft.nodes)) errors.push(t("Workflows cannot contain cycles."));
  return [...new Set(errors)];
}

export const serializeWorkflowDraft = (draft: WorkflowDraft | null) => JSON.stringify(draft);
