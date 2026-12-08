import { t } from '../localization/translate';
import type { AppError, BackendConnectionStatus } from '../types';

export type ConnectionState = 'unchecked' | BackendConnectionStatus['state'];
export interface ConnectionSnapshot {
  state: ConnectionState;
  scope: string;
  baseUrl: string;
  checking: boolean;
  revision: number;
}

const listeners = new Set<() => void>();
let snapshot: ConnectionSnapshot = { state: 'unchecked', scope: '', baseUrl: '', checking: false, revision: 0 };
let generation = 0;
let requestSequence = 0;
let healthState: ConnectionState = 'unchecked';
const failures = new Map<string, number>();

function publish(values: Partial<ConnectionSnapshot>) {
  snapshot = { ...snapshot, ...values, revision: snapshot.revision + 1 };
  for (const listener of listeners) listener();
}

export const backendConnection = {
  getSnapshot: () => snapshot,
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  select(scope: string, baseUrl = '') {
    if (snapshot.scope === scope && snapshot.baseUrl === baseUrl) return;
    generation++;
    failures.clear();
    healthState = 'unchecked';
    publish({ scope, baseUrl, state: 'unchecked', checking: false });
  },
  begin() { return { generation, sequence: ++requestSequence }; },
  current(ticket: { generation: number }) { return ticket.generation === generation; },
  checking(value: boolean) { publish({ checking: value }); },
  probe(result: BackendConnectionStatus, ticket: { generation: number; sequence: number }) {
    if (!this.current(ticket)) return;
    // An older successful probe must not erase a newer transport failure.
    if (result.state === 'reachable' && [...failures.values()].some((sequence) => sequence > ticket.sequence)) return;
    healthState = result.state;
    publish({ state: healthState === 'reachable' && failures.size ? 'degraded' : healthState });
  },
  success(resource: string, ticket: { generation: number; sequence: number }) {
    if (!this.current(ticket)) return;
    const failedAt = failures.get(resource);
    if (failedAt !== undefined && failedAt <= ticket.sequence) failures.delete(resource);
    // Recovery of the connection itself is confirmed by the independent probe.
    if (failedAt !== undefined && healthState === 'reachable') publish({ state: failures.size ? 'degraded' : 'reachable' });
  },
  failure(resource: string, error: AppError, ticket: { generation: number; sequence: number }) {
    if (!this.current(ticket)) return;
    if (isTransportError(error)) {
      healthState = 'unreachable';
      failures.set(resource, requestSequence + 1);
      publish({ state: 'unreachable' });
    } else if (error.status && error.status >= 500) {
      failures.set(resource, requestSequence + 1);
      publish({ state: healthState === 'unreachable' ? 'unreachable' : 'degraded' });
    }
  },
};

export function isTransportError(error: AppError) {
  return error.code === 'network_error' || error.code === 'session_refresh_unreachable';
}

export function backendUnavailableError(): AppError {
  return { code: 'backend_unavailable', get message() { return t("The backend is unavailable. Your changes have not been submitted. Try again when the connection returns."); } };
}

export function backendWritesBlocked() {
  return snapshot.scope === 'signing-out' || snapshot.scope === 'expired' || snapshot.state === 'unreachable' || (Boolean(snapshot.baseUrl) && snapshot.state === 'unchecked');
}

// Mutation failures are cleared only by a successful read of the corresponding feature.
export function backendResource(method: string, args: unknown[] = []) {
  if (['provisionProject', 'saveProjectNote', 'linkProjectSource', 'unlinkProjectSource', 'listProjectSources'].includes(method))
    return `project-files:${String(args[0])}`;
  if (/Chat|Message/.test(method)) return 'chats';
  if (/Question/.test(method)) return 'questions';
  if (/Notification/.test(method)) return 'notifications';
  if (/WorkflowResult/.test(method)) return 'workflow-results';
  if (/Workflow|delegationTargets/.test(method)) return 'workflows';
  if (/Job|jobDeletion/.test(method)) return 'jobs';
  if (/Task/.test(method)) return 'tasks';
  if (/Skill|skillDeletion/.test(method)) return 'skills';
  if (/UserAgentMemory|AgentMemory/.test(method)) return 'agent-memory';
  if (/Telegram|Channel/.test(method)) return 'channels';
  if (/Email/.test(method)) return 'email';
  if (/Provider/.test(method)) return 'providers';
  if (/Tool/.test(method)) return 'tools';
  if (/Mcp/.test(method)) return 'mcp';
  if (/SearchSettings/.test(method)) return 'search-settings';
  if (/Monitoring/.test(method)) return 'monitoring';
  if (/Compute/.test(method)) return 'compute';
  if (/WorkspaceSettings/.test(method)) return 'workspace-settings';
  if (/Workspace|Vault/.test(method)) return 'workspaces';
  if (/DeadLetter/.test(method)) return 'dead-letters';
  if (/User|Assignment/.test(method)) return 'users';
  if (/Agent/.test(method)) return 'agents';
  if (/Avatar|Profile/.test(method)) return 'profile';
  return method;
}
