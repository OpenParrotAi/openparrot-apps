import { describe, expect, it } from 'vitest';
import { notificationExecutionTarget } from '../lib/notificationLinks';

describe('notification execution links', () => {
  it('normalizes task run identifiers from PascalCase fields', () => {
    expect(notificationExecutionTarget({ Severity: 'Error', AgentId: 'agent-1', RunId: 'run-1' })).toEqual({ agentId: 'agent-1', runId: 'run-1', planId: undefined });
  });

  it('normalizes workflow plan identifiers from metadata JSON', () => {
    expect(notificationExecutionTarget({ severity: 'error', metadataJson: JSON.stringify({ PlanId: 'plan-1', AgentId: 'owner' }) })).toEqual({ agentId: 'owner', runId: undefined, planId: 'plan-1' });
  });

  it('does not create links from display text, malformed metadata, or successful records', () => {
    expect(notificationExecutionTarget({ severity: 'error', message: 'Run abc failed.' })).toBeUndefined();
    expect(notificationExecutionTarget({ severity: 'error', metadataJson: '{broken' })).toBeUndefined();
    expect(notificationExecutionTarget({ severity: 'success', runId: 'run-1' })).toBeUndefined();
  });
});
