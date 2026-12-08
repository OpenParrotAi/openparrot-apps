import type { LocalizationPreferences } from '../localization/preferences';
import type { ChatSessionRecord } from '../types';
import type { OpenParrotApi } from './ipc';
import { desktopPreviewEnvironment } from './environment';
import type { Agent, ComputeTimeseriesPoint, MonitoringSettingsRecord, SessionSummary } from '../types';

export const mockSession: SessionSummary = {
  authenticated: true, initializing: false, baseUrl: 'https://openparrot.test', email: 'user@example.test',
  userId: 'user-1', role: 'User', sessionId: 'session-1', sessionPolicy: 'default',
  storage: { kind: 'nativeVault', persistent: true }, loginHint: { baseUrl: 'https://openparrot.test', email: 'user@example.test' },
  legacyImportSupported: false,
};

export function createMockApi(overrides: Partial<OpenParrotApi> = {}): OpenParrotApi {
  const fallback = async () => ({});
  return new Proxy({}, {
    get: (_target, key) => {
      if (key in overrides) return overrides[key as keyof OpenParrotApi];
      if (key === 'checkBackendConnection') return async () => ({ state: 'reachable' });
      if (key === 'appEnvironment') return async () => desktopPreviewEnvironment;
      if (key === 'initializeSession' || key === 'sessionSummary' || key === 'login' || key === 'logout') return async () => mockSession;
      if (key === 'projectsForSource' || key === 'listProjects' || key === 'listProjectSources' || key === 'listProjectChats') return async () => [];
      if (key === 'listChatNavigation' || key === 'getChatSession') return async () => { throw { code: 'http_error', status: 404, message: 'Not supported' }; };
      if (key === 'listPictures') return async () => ({ items: [], total: 0, offset: 0, limit: 24 });
      if (key === 'pictureTags') return async () => [];
      if (key === 'getAgentOrder') return async () => [];
      if (key === 'listChatSessions') return async (agentId: string) => ({ items: [{ chatSessionId: `default-${agentId}`, agentId, title: 'Previous chat', createdAt: new Date().toISOString(), lastActivityAt: new Date().toISOString(), isWorking: false, hasPendingQuestion: false }] });
      return fallback;
    },
  }) as OpenParrotApi;
}

const previewAgents: Agent[] = [
  { agentId: 'conrad', displayName: 'Conrad', description: 'Main agent and delegation coordinator.', provider: 'OpenRouter', model: 'openai/gpt-5.6-terra', kind: 'UserAgent', delegationAllowlist: ['researcher', 'writer'], allowedToolRiskLevels: ['low', 'medium', 'high'], toolAllowlist: ['agent_*'], skillAllowlist: [], maxToolIterations: 10 },
  { agentId: 'researcher', displayName: 'Researcher', description: 'Finds and synthesizes information.', provider: 'OpenRouter', model: 'openai/gpt-5.6-terra', kind: 'BackofficeAgent', delegationAllowlist: [], allowedToolRiskLevels: ['low', 'medium'], toolAllowlist: ['web*'], skillAllowlist: [], maxToolIterations: 6 },
  { agentId: 'writer', displayName: 'Writer', description: 'Turns ideas into polished drafts.', provider: 'OpenRouter', model: 'openai/gpt-5.6-terra', kind: 'BackofficeAgent', delegationAllowlist: [], allowedToolRiskLevels: ['low', 'medium'], toolAllowlist: ['file*'], skillAllowlist: [], maxToolIterations: 6 },
];
const previewAdminSession = { ...mockSession, role: 'Admin' };

let previewCurrency = 'USD';
let previewLocalization: LocalizationPreferences | null = null;
export const desktopPreviewMockApi = createMockApi({
  initializeSession: async () => previewAdminSession,
  sessionSummary: async () => previewAdminSession,
  checkForUpdates: async () => ({ state: 'upToDate', currentVersion: desktopPreviewEnvironment.version, downloads: [], compatibilityConfirmed: false, fromCache: false }),
  adminListAgents: async () => previewAgents,
  adminListUsers: async () => [{ userId: 'user-1', email: 'admin@openparrot.test', displayName: 'OpenParrot Admin', role: 'Admin', disabled: false }],
  adminGetAgent: async (agentId) => previewAgents.find((agent) => agent.agentId === agentId) ?? previewAgents[0]!,
  adminGetBillingCurrency: async () => ({ currencyCode: previewCurrency, locked: false }),
  adminChangeBillingCurrency: async (currencyCode) => { previewCurrency = currencyCode; return { currencyCode, locked: false }; },
  adminListProviders: async () => [{ currencyCode: previewCurrency, provider: 'OpenRouter', hasApiKey: true, apiKeyState: 'Present', availableModels: ['openai/gpt-5.6-terra'], enabledModels: ['openai/gpt-5.6-terra'] }],
  adminGetWorkspaceSettings: async () => ({ globalInstructions: '# Workspace instructions\n\nKeep responses accurate and protect secrets.', updatedAt: new Date().toISOString() }),
  adminSaveWorkspaceSettings: async (body) => ({ globalInstructions: String(body.globalInstructions ?? ''), updatedAt: new Date().toISOString() }),
  adminGetChatHistorySettings: async () => ({ warningEnabled: true, warningInputTokenThreshold: 80000, updatedAt: new Date().toISOString() }),
  adminSaveChatHistorySettings: async (body) => ({ warningEnabled: Boolean(body.warningEnabled), warningInputTokenThreshold: Number(body.warningInputTokenThreshold ?? 80000), updatedAt: new Date().toISOString() }),
  adminSaveProvider: async (provider, body) => ({ provider, hasApiKey: Boolean(body.apiKey), apiKeyState: body.apiKey ? 'Present' : 'Missing', availableModels: Array.isArray(body.enabledModels) ? body.enabledModels as string[] : [], enabledModels: Array.isArray(body.enabledModels) ? body.enabledModels as string[] : [], modelPricing: [], updatedAt: new Date().toISOString() }),
  adminRefreshProviderModels: async (provider) => ({ provider, hasApiKey: true, apiKeyState: 'Present', availableModels: ['openai/gpt-5.6-terra'], enabledModels: ['openai/gpt-5.6-terra'], modelPricing: [], updatedAt: new Date().toISOString() }),
  adminListTools: async () => [{ name: 'agent_delegate', definition: { riskLevel: 'medium' } }, { name: 'web_search', definition: { riskLevel: 'low' } }, { name: 'file_write', definition: { riskLevel: 'medium' } }],
  adminGetAgentMarkdown: async () => ({ markdown: '# Operating instructions\n\nWork carefully and report concrete results.' }),
  adminListTelegramChannels: async () => [{ channelId: 'telegram-main', displayName: 'Workspace bot', enabled: true, pollingEnabled: true, allowedUsers: [] }],
  adminSaveTelegramChannel: async (channelId, body) => ({ channelId, displayName: String(body.displayName ?? channelId), enabled: Boolean(body.enabled), pollingEnabled: Boolean(body.pollingEnabled), parseMode: String(body.parseMode ?? 'Markdown'), allowedUsers: [] }),
  adminGetAgentTelegramBinding: async () => null,
  adminListEmailAccounts: async () => [{ accountId: 'mail-main', displayName: 'Main mailbox', fromAddress: 'team@example.test', enabled: true, imapHost: 'imap.example.test', imapPort: 993, imapUseSsl: true, smtpHost: 'smtp.example.test', smtpPort: 587, smtpSecurity: 'StartTls' }],
  adminSaveEmailAccount: async (accountId, body) => ({ accountId, displayName: String(body.displayName ?? accountId), ...body }),
  adminTestEmail: async () => ({ imapOk: true, smtpOk: true }),
  adminGetEmailPolling: async (accountId) => ({ accountId, enabled: true, pollingIntervalSeconds: 300, folder: 'INBOX', lastSeenImapUid: 0 }),
  adminSaveEmailPolling: async (accountId, body) => ({ accountId, enabled: Boolean(body.enabled), pollingIntervalSeconds: Number(body.pollingIntervalSeconds ?? 300), folder: String(body.folder ?? 'INBOX'), lastSeenImapUid: 0 }),
  adminListEmailRules: async () => [],
  adminGetSearchSettings: async () => ({ provider: 'Disabled', hasTavilyApiKey: false, searchDepth: 'basic', maxResults: 5, includeAnswer: true }),
  adminSaveSearchSettings: async (body) => ({ provider: String(body.provider ?? 'Disabled') as 'Disabled', hasTavilyApiKey: Boolean(body.tavilyApiKey), searchDepth: String(body.searchDepth ?? 'basic'), maxResults: Number(body.maxResults ?? 5), includeAnswer: Boolean(body.includeAnswer) }),
  adminGetToolRuntime: async () => null,
  adminSaveToolRuntime: async (toolName, body) => ({ toolName, values: body.values as Record<string, string> ?? {}, secretKeys: [], secretPreviews: {} }),
  adminListMcpServers: async () => [],
  adminGetStatisticsOverview: async ({ from, to }) => ({
    from, to, userCount: 3, agentCount: 4, taskTotal: 7, tasksByStatus: { Done: 5, InProgress: 2 },
    jobCount: 2, jobsEnabled: 2, jobsDisabled: 0, runTotal: 18, runsByStatus: { Completed: 15, Failed: 3 },
    inputTokens: 2_450_000, outputTokens: 318_000, estimatedCost: 4.2875, usageRecordCount: 42,
  }),
  adminGetStatisticsProviders: async () => [
    { provider: 'OpenRouter', model: 'openai/gpt-5.6-terra', inputTokens: 1_850_000, outputTokens: 238_000, estimatedCost: 3.72, runCount: 14, recordCount: 30, lastActivityAt: new Date().toISOString() },
    { provider: 'OpenRouter', model: 'deepseek/deepseek-v4-flash', inputTokens: 600_000, outputTokens: 80_000, estimatedCost: 0.5675, runCount: 4, recordCount: 12, lastActivityAt: new Date().toISOString() },
  ],
  adminGetStatisticsAgents: async () => previewAgents.slice(0, 2).map((agent, index) => ({ agentId: agent.agentId, inputTokens: index ? 600_000 : 1_850_000, outputTokens: index ? 80_000 : 238_000, estimatedCost: index ? 0.5675 : 3.72, runCount: index ? 4 : 14, recordCount: index ? 12 : 30, lastActivityAt: new Date().toISOString() })),
  adminGetStatisticsUsers: async () => [{ userId: 'user-1', inputTokens: 2_450_000, outputTokens: 318_000, estimatedCost: 4.2875, runCount: 18, recordCount: 42, lastActivityAt: new Date().toISOString() }],
  adminGetStatisticsTimeseries: async () => [
    { bucket: new Date(Date.now() - 86_400_000).toISOString(), provider: 'OpenRouter', inputTokens: 850_000, outputTokens: 108_000, estimatedCost: 1.42 },
    { bucket: new Date().toISOString(), provider: 'OpenRouter', inputTokens: 1_600_000, outputTokens: 210_000, estimatedCost: 2.8675 },
  ],
  adminGetStatisticsBudgets: async () => [{ provider: 'OpenRouter', monthlyMoneyCap: 30, spentMonthToDate: 4.2875, remainingAmount: 25.7125, capSource: 'Admin', monthlyTokenCap: null, usedMonthToDateTokens: 2_768_000, remainingTokens: null, tokenCapSource: 'None', billingSource: 'None', externalAvailableAmount: null, externalTotalGrantedAmount: null, liveFetchedAt: null, liveError: null, inputTokens: 2_450_000, outputTokens: 318_000, recordCount: 42, monthStartUtc: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString() }],
  adminGetComputeOverview: async () => ({ lastCollectedAt: new Date().toISOString(), stale: false, collectionIntervalSeconds: 60, stack: { cpuPercent: 31.4, cpuCores: 2.51, memoryUsedBytes: 5_400_000_000, memoryTotalBytes: 16_000_000_000, memoryPercent: 33.75, networkReceiveBytesPerSecond: 128_000, networkTransmitBytesPerSecond: 74_000, blockReadBytesPerSecond: 92_000, blockWriteBytesPerSecond: 38_000 }, services: ['openparrotai-connect', 'openparrotai-route', 'openparrotai-session', 'openparrotai-settings', 'openparrotai-identity', 'openparrotai-postgres'].map((serviceKey, index) => ({ serviceKey, instanceId: `preview-${index}`, containerId: `container-${index}`, state: 'running', health: 'healthy', cpuPercent: 12 + index * 3, cpuCores: .12 + index * .03, memoryUsedBytes: 350_000_000 + index * 55_000_000, memoryLimitBytes: 2_000_000_000, memoryPercent: 18 + index * 2, pids: 15 + index, networkReceiveBytesPerSecond: 10_000 + index * 1_000, networkTransmitBytesPerSecond: 8_000 + index * 900, blockReadBytesPerSecond: 5_000 + index * 700, blockWriteBytesPerSecond: 3_000 + index * 500, restartCount: 0, startedAt: new Date(Date.now() - 86_400_000).toISOString(), collectedAt: new Date().toISOString(), error: null })), filesystems: [{ filesystemKey: 'docker-root', displayName: 'Docker backing filesystem', totalBytes: 500_000_000_000, availableBytes: 320_000_000_000, usedBytes: 180_000_000_000, usedPercent: 36, collectedAt: new Date().toISOString(), error: null }], activeRunCount: 2, activeAlertCount: 1 }),
  adminGetComputeTimeseries: async ({ from, to, serviceKey }) => [...Array.from({ length: 12 }, (_, index) => ({ bucket: new Date(new Date(from).getTime() + (new Date(to).getTime() - new Date(from).getTime()) * index / 11).toISOString(), targetKind: 'service', targetId: serviceKey ?? 'openparrotai-route', cpuAverage: 20 + Math.sin(index) * 8, cpuMaximum: 33, memoryAverage: 38 + index / 2, memoryMaximum: 46, diskAverage: null, diskMaximum: null, networkReceiveBytesPerSecond: 80_000 + index * 1_000, networkTransmitBytesPerSecond: 42_000 + index * 500, blockReadBytesPerSecond: 30_000, blockWriteBytesPerSecond: 18_000, sampleCount: 5 })), { bucket: to, targetKind: 'filesystem', targetId: 'docker-root', cpuAverage: null, cpuMaximum: null, memoryAverage: null, memoryMaximum: null, diskAverage: 36, diskMaximum: 36, networkReceiveBytesPerSecond: null, networkTransmitBytesPerSecond: null, blockReadBytesPerSecond: null, blockWriteBytesPerSecond: null, sampleCount: 1 }] as ComputeTimeseriesPoint[],
  adminGetComputeActivity: async ({ from }) => ({ items: [{ runId: 'run-preview-1', userId: 'user-1', agentId: 'researcher', channel: 'Desktop', status: 'Running', startedAt: from, completedAt: null, correlationId: 'corr-preview', jobId: null }], nextCursor: null }),
  adminListComputeAlerts: async () => ({ items: [{ eventId: 'alert-preview-1', alertKey: 'service:openparrotai-route:cpu', targetKind: 'service', targetId: 'openparrotai-route', metric: 'cpu', severity: 'Warning', transition: 'Opened', value: 83, threshold: 80, title: 'openparrotai-route CPU alert', message: 'CPU remained above 80% for three samples.', occurredAt: new Date().toISOString(), acknowledgedAt: null }], unacknowledgedCount: 1, nextCursor: null }),
  adminAcknowledgeComputeAlert: async () => ({}),
  adminGetMonitoringSettings: async () => ({ enabled: true, collectionIntervalSeconds: 60, thresholds: { cpuWarningPercent: 80, cpuCriticalPercent: 95, memoryWarningPercent: 80, memoryCriticalPercent: 95, diskWarningPercent: 80, diskCriticalPercent: 95, cpuEnabled: true, memoryEnabled: true, diskEnabled: true, healthEnabled: true, restartEnabled: true }, serviceOverrides: {}, breachSampleCount: 3, recoverySampleCount: 3, hysteresisPercentagePoints: 5, restartCount: 3, restartWindowMinutes: 10, notificationCooldownMinutes: 30, retentionHours: 48, cleanupTimeUtc: '02:00', updatedAt: new Date().toISOString() }),
  adminSaveMonitoringSettings: async (body) => ({ ...(body as MonitoringSettingsRecord), retentionHours: 48, cleanupTimeUtc: '02:00', updatedAt: new Date().toISOString() }),
  listAgents: async () => ({ agents: previewAgents }),
  getChatSession: async (agentId, chatSessionId) => { const chat = mockChats[agentId]?.find((item) => item.chatSessionId === chatSessionId); if (!chat) throw { code: 'http_error', status: 404 }; return chat; },
  listChatNavigation: async () => { throw { code: 'http_error', status: 404, message: 'Not supported' }; },
  updateChatNavigation: async () => { throw new Error('Navigation unavailable in preview'); },
  moveChatNavigation: async () => { throw new Error('Navigation unavailable in preview'); },
  listChatSessions: async (agentId) => {
    mockChats[agentId] ??= [{ chatSessionId: `default-${agentId}`, agentId, title: 'Previous chat', createdAt: new Date().toISOString(), lastActivityAt: new Date().toISOString(), isWorking: false, hasPendingQuestion: false }];
    return { items: mockChats[agentId] };
  },
  createChatSession: async (agentId) => { const chat = { chatSessionId: crypto.randomUUID(), agentId, title: 'New chat', createdAt: new Date().toISOString(), lastActivityAt: new Date().toISOString(), isWorking: false, hasPendingQuestion: false }; mockChats[agentId] = [chat, ...(mockChats[agentId] ?? [])]; return chat; },
  renameChatSession: async (agentId, id, title) => { const chat = mockChats[agentId]!.find((item) => item.chatSessionId === id)!; chat.title = title; return chat; },
  deleteChatSession: async (agentId, id) => { mockChats[agentId] = (mockChats[agentId] ?? []).filter((chat) => chat.chatSessionId !== id); },
  getChatMessages: async () => ({ messages: [{ messageId: 'welcome', role: 'assistant', content: 'Hello! What would you like to work on today?', createdAt: new Date().toISOString() }] }),
  getChatActivity: async () => ({ state: 'idle' }),
  getChatUsage: async () => ({ inputTokens: 0, outputTokens: 0, estimatedCost: 0, usageRecordCount: 0,
    knownCostRecordCount: 0, reestimatedCostRecordCount: 0, unavailableCostRecordCount: 0,
    missingInputTokenRecordCount: 0, missingOutputTokenRecordCount: 0,
    firstActivityAt: null, lastActivityAt: null, usageRetentionDays: 90 }),
  listTasks: async () => ({ tasks: [{ taskId: 'task-1', title: 'Prepare launch brief', description: 'Collect the latest product highlights.', status: 'InProgress', agentId: 'researcher' }, { taskId: 'task-2', title: 'Review release notes', status: 'Todo' }] }),
  listWorkspaces: async () => ({ workspaces: [{ workspaceId: 'vault-1', isRuntimePersonalVault: true, name: 'Product notes', description: 'Shared Markdown vault' }] }),
  listWorkflows: async () => ({ templates: [{ templateId: 'workflow-1', name: 'Research and draft', description: 'Research a topic, then prepare a structured draft.', nodes: [{ nodeId: 'one' }, { nodeId: 'two' }] }] }),
  invocationCatalog: async () => ({ skills: [], workflows: [{ templateId: 'workflow-1', shortName: 'research-and-draft', name: 'Research and draft', description: 'Research a topic, then prepare a structured draft.' }] }),
  delegationTargets: async () => ({ targets: [{ agentId: 'researcher', displayName: 'Researcher' }, { agentId: 'writer', displayName: 'Writer' }] }),
  listJobs: async () => ({ jobs: [{ jobId: 'job-1', name: 'Morning briefing', enabled: true, agentId: 'researcher', cron: '0 8 * * 1-5' }] }),
  listSkills: async () => ({ skills: [{
    name: 'summarize',
    description: 'Summarize a document with decisions and next steps.',
    markdown: '# Summarize\n\nReturn a concise summary with decisions and next steps.',
    ownerUserId: 'user-1',
    synonyms: ['summary', 'recap'],
    skillType: 'UserSkill',
    availability: 'Global',
    editability: 'User',
    agentAllowance: 'AllowanceRequired',
  }] }),
  getLocalization: async () => previewLocalization,
  saveLocalization: async (body, initializeOnly) => { if (!initializeOnly || !previewLocalization) previewLocalization = body; return previewLocalization; },
  getProfile: async () => ({ displayName: 'OpenParrot User', email: 'user@example.test' }),
  usageLimit: async () => ({
    kind: 'Unlimited', state: 'Unlimited', totalTokens: 3_755_178, estimatedCost: 0.370115,
    periodStartUtc: '2026-08-01T00:00:00Z', periodEndUtc: '2026-09-01T00:00:00Z', nextAutomaticResetUtc: '2026-09-01T00:00:00Z',
  }),
  listNotifications: async () => ({ notifications: [] }), listPendingQuestions: async () => ({ questions: [] }),
});

const mockChats: Record<string, ChatSessionRecord[]> = {};
