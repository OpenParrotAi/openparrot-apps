import { asRecord, type JsonRecord, type NotificationRecord } from '../types';

export interface NotificationExecutionTarget {
  agentId?: string;
  runId?: string;
  planId?: string;
}

const fieldValue = (record: JsonRecord, ...keys: string[]) => keys
  .map((key) => record[key])
  .find((value) => typeof value === 'string' && value.trim()) as string | undefined;

const metadataOf = (record: NotificationRecord): JsonRecord => {
  const source = record.metadata ?? record.metadataJson ?? record.Metadata ?? record.MetadataJson;
  if (typeof source === 'object' && source) return asRecord(source);
  if (typeof source !== 'string' || !source.trim()) return {};
  try {
    return asRecord(JSON.parse(source));
  } catch {
    return {};
  }
};

export function notificationExecutionTarget(record: NotificationRecord): NotificationExecutionTarget | undefined {
  const metadata = metadataOf(record);
  const severity = (fieldValue(record, 'severity', 'Severity') ?? fieldValue(metadata, 'severity', 'Severity') ?? '').toLowerCase();
  if (!['error', 'failed', 'failure', 'critical'].includes(severity)) return undefined;
  const agentId = fieldValue(record, 'agentId', 'AgentId') ?? fieldValue(metadata, 'agentId', 'AgentId');
  const runId = fieldValue(record, 'runId', 'RunId') ?? fieldValue(metadata, 'runId', 'RunId');
  const planId = fieldValue(record, 'planId', 'PlanId') ?? fieldValue(metadata, 'planId', 'PlanId');
  return runId || planId ? { agentId, runId, planId } : undefined;
}
