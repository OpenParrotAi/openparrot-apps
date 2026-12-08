import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkflowDraft, effectiveWorkflowOutputNodeIds, isCanonicalWorkflowNodeName, nextWorkflowNodeName, validateWorkflowDraft, workflowCanvasLayout, workflowConnectorGeometry, workflowConnectorPath, workflowDraftToPayload, workflowNodeNameError, workflowSinkNodeIds, workflowTemplateToDraft, WORKFLOW_NODE_MIN_HEIGHT, WORKFLOW_NODE_NAME_DUPLICATE_ERROR, WORKFLOW_NODE_NAME_FORMAT_ERROR, WORKFLOW_NODE_WIDTH, type WorkflowDraft } from '../lib/workflowEditor';

afterEach(() => vi.restoreAllMocks());

const validDraft = (): WorkflowDraft => ({
  templateId: 'template-1',
  name: ' Research flow ',
  description: ' Draft description ',
  ownerAgentId: 'owner',
  outputNodeIds: ['node-1'],
  isNew: true,
  nodes: [{
    nodeId: 'node-1', targetAgentId: 'worker', task: ' Do the work ', dependsOn: [],
    continueOnFailure: false, includeConversationHistory: true, position: { x: 160, y: 120 },
  }],
});

describe('workflow editor contract', () => {
  it('creates an explicitly new draft with a stable client-generated template id', () => {
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('11111111-1111-4111-8111-111111111111');
    expect(createWorkflowDraft('owner')).toMatchObject({
      templateId: '11111111-1111-4111-8111-111111111111',
      name: 'New workflow', ownerAgentId: 'owner', outputNodeIds: null, nodes: [], isNew: true,
    });
  });

  it('builds the canonical web-admin payload', () => {
    expect(workflowDraftToPayload(validDraft())).toEqual({
      ownerAgentId: 'owner', name: 'Research flow', shortName: undefined, availability: 'User', editability: 'User', description: 'Draft description', outputNodeIds: ['node-1'],
      nodes: [{ nodeId: 'node-1', targetAgentId: 'worker', task: 'Do the work', dependsOn: null, continueOnFailure: false, includeConversationHistory: true }],
      layout: [{ nodeId: 'node-1', x: 160, y: 120 }],
    });
  });

  it('validates canonical node slugs and generates the next readable default', () => {
    expect(isCanonicalWorkflowNodeName('research')).toBe(true);
    expect(isCanonicalWorkflowNodeName('research-2')).toBe(true);
    expect(isCanonicalWorkflowNodeName('a'.repeat(64))).toBe(true);
    for (const invalid of ['', 'Research', 'research_notes', 'research notes', 'research\n', 'research--notes', '-research', 'research-', 'research.notes', 'a'.repeat(65)]) {
      expect(isCanonicalWorkflowNodeName(invalid)).toBe(false);
    }

    const draft = validDraft();
    draft.nodes.push({ ...draft.nodes[0]!, nodeId: 'node-3' });
    expect(nextWorkflowNodeName(draft.nodes)).toBe('node-2');
    expect(workflowNodeNameError('Research', draft.nodes)).toBe(WORKFLOW_NODE_NAME_FORMAT_ERROR);
    expect(workflowNodeNameError('node-1', draft.nodes, 'node-3')).toBe(WORKFLOW_NODE_NAME_DUPLICATE_ERROR);
  });

  it('accepts PascalCase templates and marks persisted drafts as existing', () => {
    const draft = workflowTemplateToDraft({
      TemplateId: 'template-1', Name: 'Flow', Description: 'Description', OwnerAgentId: 'owner', FinalNodeId: 'node-1',
      Nodes: [{ NodeId: 'node-1', TargetAgentId: 'worker', Task: 'Work', DependsOn: null }],
      Layout: [{ NodeId: 'node-1', X: 250, Y: 175 }],
    });
    expect(draft).toMatchObject({ templateId: 'template-1', name: 'Flow', ownerAgentId: 'owner', outputNodeIds: ['node-1'], isNew: false });
    expect(draft.nodes[0]).toMatchObject({ nodeId: 'node-1', targetAgentId: 'worker', position: { x: 250, y: 180 } });
  });

  it('normalizes invalid and negative layouts into a visible expanding canvas', () => {
    const draft = workflowTemplateToDraft({
      TemplateId: 'template-1', Name: 'Flow', OwnerAgentId: 'owner', FinalNodeId: 'node-1',
      Nodes: [
        { NodeId: 'node-1', TargetAgentId: 'worker', Task: 'First', DependsOn: [] },
        { NodeId: 'node-2', TargetAgentId: 'worker', Task: 'Second', DependsOn: ['node-1'] },
      ],
      Layout: [{ NodeId: 'node-1', X: -500, Y: 'invalid' }, { NodeId: 'node-2', X: 1200, Y: -300 }],
    });
    expect(draft.nodes.every((node) => Number.isFinite(node.position.x) && Number.isFinite(node.position.y))).toBe(true);
    expect(Math.min(...draft.nodes.map((node) => node.position.x))).toBeGreaterThanOrEqual(WORKFLOW_NODE_WIDTH / 2);
    expect(Math.min(...draft.nodes.map((node) => node.position.y))).toBeGreaterThanOrEqual(WORKFLOW_NODE_MIN_HEIGHT / 2);
    expect(workflowCanvasLayout(draft.nodes).stageWidth).toBeGreaterThan(760);
    expect(workflowConnectorPath(draft.nodes[0]!, draft.nodes[1]!)).toMatch(/^M .* C /);
    expect(workflowConnectorGeometry(draft.nodes[0]!, draft.nodes[1]!).midpoint).toEqual({
      x: (draft.nodes[0]!.position.x + draft.nodes[1]!.position.x) / 2,
      y: (draft.nodes[0]!.position.y + draft.nodes[1]!.position.y) / 2,
    });
  });

  it('rejects invalid owners, targets, dependencies, cycles, and output nodes', () => {
    const draft = validDraft();
    draft.ownerAgentId = 'unassigned';
    draft.outputNodeIds = [];
    draft.nodes.push({ ...draft.nodes[0]!, nodeId: 'node-2', dependsOn: ['node-3'], targetAgentId: 'outside' });
    const errors = validateWorkflowDraft(draft, new Set(['owner']), new Set(['worker']));
    expect(errors).toEqual(expect.arrayContaining([
      'Select an assigned user agent as owner.',
      'Every target must be in the owner agent’s delegation allowlist.',
      'Select at least one valid output node.',
      'Dependencies must reference another existing node.',
    ]));

    const cyclic = validDraft();
    cyclic.nodes.push({ ...cyclic.nodes[0]!, nodeId: 'node-2', dependsOn: ['node-1'] });
    cyclic.nodes[0]!.dependsOn = ['node-2'];
    expect(validateWorkflowDraft(cyclic, new Set(['owner']), new Set(['worker']))).toContain('Workflows cannot contain cycles.');
  });

  it('infers every DAG sink until outputs are explicitly selected', () => {
    const draft = validDraft();
    draft.outputNodeIds = null;
    draft.nodes.push({ ...draft.nodes[0]!, nodeId: 'node-2', dependsOn: ['node-1'] });
    draft.nodes.push({ ...draft.nodes[0]!, nodeId: 'node-3', dependsOn: ['node-1'] });
    expect(workflowSinkNodeIds(draft.nodes)).toEqual(['node-2', 'node-3']);
    expect(effectiveWorkflowOutputNodeIds(draft)).toEqual(['node-2', 'node-3']);
    expect(workflowDraftToPayload(draft).outputNodeIds).toEqual(['node-2', 'node-3']);
  });

  it('rejects invalid and case-insensitive duplicate node names in a workflow draft', () => {
    const draft = validDraft();
    draft.nodes.push({ ...draft.nodes[0]!, nodeId: 'Node-1' });
    const errors = validateWorkflowDraft(draft, new Set(['owner']), new Set(['worker']));
    expect(errors).toContain(WORKFLOW_NODE_NAME_FORMAT_ERROR);
    expect(errors).toContain(WORKFLOW_NODE_NAME_DUPLICATE_ERROR);
  });
});
