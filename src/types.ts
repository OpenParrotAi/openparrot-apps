import { t, localizedError } from './localization/translate';
export interface BillingCurrency { currencyCode: string; locked: boolean }
export type JsonRecord = Record<string, unknown>;

export type { BackendConnectionStatus } from '../src-tauri/bindings/BackendConnectionStatus';

export interface AppError {
  code: string;
  message: string;
  status?: number;
  retryAfterSeconds?: number;
  fieldErrors?: Record<string, string[]>;
}

export interface StorageStatus { kind: string; persistent: boolean; message?: string }
export interface LoginHint { baseUrl?: string; email?: string }
export interface LoginPreferencesV1 { version: 1; baseUrl: string; email: string }
export interface ClientCompatibilityStatus {
  state: 'unchecked' | 'compatible' | 'incompatible' | 'legacy' | 'unavailable';
  appVersion: string;
  baseUrl?: string;
  backendVersion?: string;
  apiContract?: number;
  minimumAppVersion?: string;
  message?: string;
}
export interface ReleaseDownload { label: string; url: string }
export interface UpdateStatus {
  state: 'upToDate' | 'available' | 'error';
  currentVersion: string;
  latestVersion?: string;
  downloads: ReleaseDownload[];
  message?: string;
  compatibilityConfirmed: boolean;
  fromCache: boolean;
}
export interface SessionSummary {
  authenticated: boolean;
  initializing: boolean;
  baseUrl?: string;
  email?: string;
  displayName?: string;
  userId?: string;
  role?: string;
  sessionId?: string;
  sessionPolicy?: string;
  storage: StorageStatus;
  loginHint: LoginHint;
  warning?: string;
  legacyImportSupported: boolean;
}

export interface LegacyImportResult { imported: boolean; summary: SessionSummary }
export interface AdminApiRequest {
  operation: string;
  id?: string;
  secondaryId?: string;
  query?: Record<string, string>;
  body?: JsonRecord;
}

export interface UserErasureStatus {
  jobId: string; status: string; requestedAt: string; deadlineAt: string;
  automaticStartAt?: string | null; startedAt?: string | null; completedAt?: string | null;
  lastErrorCode?: string | null; attemptCount: number; slaBreached: boolean;
}
export interface AdminUser extends JsonRecord {
  userId: string;
  email: string;
  displayName: string;
  role: 'Admin' | 'User' | string;
  disabled: boolean;
  createdAt?: string;
  updatedAt?: string;
  avatarUpdatedAt?: string | null;
  erasure?: UserErasureStatus | null;
}
export interface UserAgentAssignments extends JsonRecord { userId: string; agentIds: string[]; updatedAt?: string }
export interface UserWorkspaceProfile extends JsonRecord {
  userId: string; workspaceId: string; displayName: string; enabled: boolean;
  agentAccessMode?: 'none' | 'readOnly' | 'readWrite'; isRuntimePersonalVault?: boolean; vaultRootPath?: string; accessMode?: string; instructionsMarkdown?: string | null;
  defaultInboxFolder?: string | null; templatesFolder?: string | null; allowedWriteFolders?: string[]; deniedFolders?: string[];
  linkStyle?: string; conflictPolicy?: string; updatedAt?: string;
}
export interface TelegramChannelRecord extends JsonRecord {
  channelId: string; displayName: string; enabled?: boolean; hasBotToken?: boolean; botTokenPreview?: string | null; pollingEnabled?: boolean; parseMode?: string | null;
  assignedAgentId?: string | null; assignedAgentDisplayName?: string | null;
  allowedUsers?: Array<{ userId: string; chatId: string | number; updatedAt?: string; displayName?: string | null; email?: string | null }>;
  updatedAt?: string;
}
export interface AgentChannelBinding extends JsonRecord { agentId: string; channelKind: 'Telegram' | 'Email'; channelId: string; enabled: boolean; updatedAt?: string }
export interface EmailAccountRecord extends JsonRecord {
  accountId: string; displayName: string; enabled?: boolean; imapHost?: string; imapPort?: number; imapUseSsl?: boolean;
  imapUsername?: string; hasImapPassword?: boolean; smtpHost?: string; smtpPort?: number; smtpSecurity?: string;
  smtpUsername?: string; hasSmtpPassword?: boolean; fromAddress?: string; ownerUserId?: string | null; updatedAt?: string;
}
export interface EmailPollingRecord extends JsonRecord { accountId: string; enabled: boolean; pollingIntervalSeconds: number; folder: string; lastSeenImapUid: number; updatedAt?: string }
export interface EmailTestResult extends JsonRecord { imapOk: boolean; imapError?: string | null; smtpOk: boolean; smtpError?: string | null }
export interface EmailRoutingRule extends JsonRecord {
  ruleId: string; accountId: string; priority: number; targetAgentId: string; enabled: boolean;
  matchFolder?: string | null; matchFromContains?: string | null; matchToContains?: string | null; matchSubjectContains?: string | null; updatedAt?: string;
}
export interface AdminRun extends JsonRecord {
  runId: string; agentId: string; userId?: string; channel?: string; status?: string; jobId?: string | null;
  createdAt?: string; startedAt?: string; completedAt?: string; resultSummary?: string | null; failureReason?: string | null;
  inputTokens?: number | null; outputTokens?: number | null; estimatedCost?: number | null;
}
export interface AdminRunStep extends JsonRecord { stepId: string; runId?: string; stepOrder: number; stepType: string; status?: string; name?: string | null; input?: string | null; output?: string | null; error?: string | null; startedAt?: string; completedAt?: string | null }
export interface DeadLetter extends JsonRecord { id?: number; deadLetterId?: number; agentId?: string; channel?: string; failure?: string; error?: string; createdAt?: string }
export type { DownloadWorkspaceNoteRequest } from '../src-tauri/bindings/DownloadWorkspaceNoteRequest';
export type { DownloadResult } from '../src-tauri/bindings/DownloadResult';

export type AgentKind = 'UserAgent' | 'BackofficeAgent';
export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type ProviderCredentialState = 'Missing' | 'Present' | 'ReentryRequired';
export interface Agent extends JsonRecord {
  agentId: string; displayName?: string; name?: string; description?: string; provider?: string; model?: string;
  secondaryProvider?: string | null; secondaryModel?: string | null;
  kind?: AgentKind; avatarUpdatedAt?: string | null; toolAllowlist?: string[]; skillAllowlist?: string[];
  delegationAllowlist?: string[]; allowedToolRiskLevels?: string[] | null; maxToolIterations?: number | null;
}
export interface ProviderSettingsRecord extends JsonRecord {
  currencyCode?: string; currencyLocked?: boolean; importedModelPricing?: ProviderModelPricingRecord[];
  provider: string; hasApiKey?: boolean; apiKeyState?: ProviderCredentialState; apiKeyPreview?: string | null; availableModels: string[]; enabledModels: string[];
  modelPricing?: ProviderModelPricingRecord[]; baseUrl?: string | null; monthlyMoneyCap?: number | null; monthlyTokenCap?: number | null; updatedAt?: string | null;
}
export interface ProviderModelPricingRecord { currencyCode?: string; priceSource?: string; model: string; inputPricePerMillionTokens?: number | null; outputPricePerMillionTokens?: number | null }
export interface WorkspaceSettingsRecord extends JsonRecord { globalInstructions: string; updatedAt?: string }
export interface ChatHistorySettingsRecord extends JsonRecord { warningEnabled: boolean; warningInputTokenThreshold: number; updatedAt?: string }
export type WebSearchProviderKind = 'Disabled' | 'Google' | 'Tavily' | 'ExternalTool';
export interface WebSearchSettingsRecord extends JsonRecord {
  provider: WebSearchProviderKind; hasTavilyApiKey: boolean; tavilyApiKeyPreview?: string | null; externalToolName?: string | null;
  searchDepth: string; maxResults: number; includeAnswer: boolean; updatedAt?: string | null;
}
export type ExternalToolRuntimeFieldType = 'String' | 'Secret' | 'Number' | 'Boolean' | 'Select';
export interface ExternalToolRuntimeField {
  key: string; label: string; targetEnvironmentVariable: string; type: ExternalToolRuntimeFieldType; description?: string | null;
  required?: boolean; options?: Array<{ value: string; label: string }> | null; defaultValue?: string | null;
}
export interface ExternalToolRuntimeRecord extends JsonRecord { toolName: string; values: Record<string, string>; secretKeys: string[]; secretPreviews: Record<string, string>; updatedAt?: string | null }
export interface ToolRecord extends JsonRecord {
  name: string; definition?: JsonRecord & { name?: string; description?: string | null; riskLevel?: string | null; executionKind?: string; runtimeConfigSchema?: ExternalToolRuntimeField[] | null };
  source?: string; isEditable?: boolean; kind?: 'internal' | 'external' | 'mcp'; packageRevision?: string | null;
  signerName?: string | null; signerFingerprint?: string | null; enabled?: boolean; installedAt?: string | null;
}
export type McpServerTransport = 'stdio' | 'sse' | 'streamableHttp';
export interface McpToolRecord {
  name: string; modelName: string; description: string; inputSchema: string;
  revision: string; approved: boolean; riskLevel: string;
}
export interface McpServerRecord extends JsonRecord {
  serverId: string; displayName: string; description: string; enabled: boolean; transport: McpServerTransport;
  command?: string | null; arguments?: string[] | null; url?: string | null; values?: Record<string, string> | null;
  secretKeys?: string[]; secretPreviews?: Record<string, string>; updatedAt?: string;
}
export interface StatisticsCostCoverage {
  currencyCode?: string;
  knownCostRecordCount?: number;
  reestimatedCostRecordCount?: number;
  unavailableCostRecordCount?: number;
}
export interface StatisticsOverview extends JsonRecord, StatisticsCostCoverage {
  from: string; to: string; userCount: number; agentCount: number; taskTotal: number; tasksByStatus: Record<string, number>;
  jobCount: number; jobsEnabled: number; jobsDisabled: number; runTotal: number; runsByStatus: Record<string, number>;
  inputTokens: number; outputTokens: number; estimatedCost: number; usageRecordCount: number;
}
export interface StatisticsProviderUsage extends JsonRecord, StatisticsCostCoverage {
  provider: string; model: string; inputTokens: number; outputTokens: number; estimatedCost: number;
  runCount: number; recordCount: number; lastActivityAt: string | null;
}
export interface StatisticsAgentUsage extends JsonRecord, StatisticsCostCoverage {
  agentId: string; inputTokens: number; outputTokens: number; estimatedCost: number;
  runCount: number; recordCount: number; lastActivityAt: string | null;
}
export interface StatisticsUserUsage extends JsonRecord, StatisticsCostCoverage {
  userId: string; inputTokens: number; outputTokens: number; estimatedCost: number;
  runCount: number; recordCount: number; lastActivityAt: string | null;
}
export interface StatisticsTimePoint extends JsonRecord, StatisticsCostCoverage {
  bucket: string; provider: string; inputTokens: number; outputTokens: number; estimatedCost: number;
}
export type StatisticsProviderBudgetSource = 'None' | 'Admin' | 'Live';
export interface StatisticsProviderBudget extends JsonRecord, StatisticsCostCoverage {
  provider: string; monthlyMoneyCap: number | null; spentMonthToDate: number; remainingAmount: number | null;
  capSource: StatisticsProviderBudgetSource; monthlyTokenCap: number | null; usedMonthToDateTokens: number;
  remainingTokens: number | null; tokenCapSource: StatisticsProviderBudgetSource; billingSource: StatisticsProviderBudgetSource;
  externalCurrencyCode?: string; externalAvailableAmount: number | null; externalTotalGrantedAmount: number | null; liveFetchedAt: string | null; liveError: string | null;
  inputTokens: number; outputTokens: number; recordCount: number; monthStartUtc: string;
}
export type StatisticsRange = '24h' | '7d' | '30d' | '90d' | '365d' | '730d';
export type StatisticsBucket = 'hour' | 'day';
export interface StatisticsRangeQuery { from: string; to: string }
export interface StatisticsTimeseriesQuery extends StatisticsRangeQuery { bucket: StatisticsBucket }
export interface MonitoringThresholds extends JsonRecord {
  cpuWarningPercent: number; cpuCriticalPercent: number; memoryWarningPercent: number; memoryCriticalPercent: number;
  diskWarningPercent: number; diskCriticalPercent: number; cpuEnabled: boolean; memoryEnabled: boolean;
  diskEnabled: boolean; healthEnabled: boolean; restartEnabled: boolean;
}
export interface MonitoringServiceOverride extends JsonRecord {
  enabled?: boolean | null; cpuWarningPercent?: number | null; cpuCriticalPercent?: number | null;
  memoryWarningPercent?: number | null; memoryCriticalPercent?: number | null; cpuEnabled?: boolean | null;
  memoryEnabled?: boolean | null; healthEnabled?: boolean | null; restartEnabled?: boolean | null;
}
export interface MonitoringSettingsRecord extends JsonRecord {
  enabled: boolean; collectionIntervalSeconds: number; thresholds: MonitoringThresholds;
  serviceOverrides: Record<string, MonitoringServiceOverride>; breachSampleCount: number; recoverySampleCount: number;
  hysteresisPercentagePoints: number; restartCount: number; restartWindowMinutes: number;
  notificationCooldownMinutes: number; retentionHours: number; cleanupTimeUtc: string; updatedAt: string;
}
export interface ComputeStackSnapshot extends JsonRecord {
  cpuPercent: number; cpuCores: number; memoryUsedBytes: number; memoryTotalBytes: number | null; memoryPercent: number | null;
  networkReceiveBytesPerSecond: number; networkTransmitBytesPerSecond: number; blockReadBytesPerSecond: number; blockWriteBytesPerSecond: number;
}
export interface ComputeServiceSnapshot extends JsonRecord {
  serviceKey: string; instanceId: string; containerId: string | null; state: string; health: string | null;
  cpuPercent: number | null; cpuCores: number | null; memoryUsedBytes: number | null; memoryLimitBytes: number | null;
  memoryPercent: number | null; pids: number | null; networkReceiveBytesPerSecond: number | null;
  networkTransmitBytesPerSecond: number | null; blockReadBytesPerSecond: number | null; blockWriteBytesPerSecond: number | null;
  restartCount: number; startedAt: string | null; collectedAt: string; error: string | null;
}
export interface ComputeFilesystemSnapshot extends JsonRecord {
  filesystemKey: string; displayName: string; totalBytes: number | null; availableBytes: number | null;
  usedBytes: number | null; usedPercent: number | null; collectedAt: string; error: string | null;
}
export interface ComputeOverview extends JsonRecord {
  lastCollectedAt: string | null; stale: boolean; collectionIntervalSeconds: number; stack: ComputeStackSnapshot | null;
  services: ComputeServiceSnapshot[]; filesystems: ComputeFilesystemSnapshot[]; activeRunCount: number; activeAlertCount: number;
}
export interface ComputeTimeseriesPoint extends JsonRecord {
  bucket: string; targetKind: string; targetId: string; cpuAverage: number | null; cpuMaximum: number | null;
  memoryAverage: number | null; memoryMaximum: number | null; diskAverage: number | null; diskMaximum: number | null;
  networkReceiveBytesPerSecond: number | null; networkTransmitBytesPerSecond: number | null;
  blockReadBytesPerSecond: number | null; blockWriteBytesPerSecond: number | null; sampleCount: number;
}
export interface ComputeActivityInterval extends JsonRecord {
  runId: string; userId: string; agentId: string; channel: string; status: string; startedAt: string;
  completedAt: string | null; correlationId: string | null; jobId: string | null;
}
export interface CursorPage<T> extends JsonRecord { items: T[]; nextCursor: string | null }
export interface ComputeAlertEvent extends JsonRecord {
  eventId: string; alertKey: string; targetKind: string; targetId: string; metric: string;
  severity: 'Warning' | 'Critical' | 'Recovered'; transition: 'Opened' | 'Escalated' | 'Recovered';
  value: number | null; threshold: number | null; title: string; message: string; occurredAt: string; acknowledgedAt: string | null;
}
export interface ComputeAlertListResponse extends CursorPage<ComputeAlertEvent> { unacknowledgedCount: number }
export interface ComputeRangeQuery { from: string; to: string; serviceKey?: string }
export interface ComputeActivityQuery { from: string; to: string; userId?: string; agentId?: string; channel?: string; runId?: string; limit?: number; cursor?: string }
export interface ChatMessage extends JsonRecord {
  messageId?: string;
  role?: string | number;
  content?: string;
  message?: string;
  text?: string;
  kind?: string | number;
  metadataJson?: string;
  metadata?: string | JsonRecord;
  runId?: string;
  questionId?: string;
  askingAgentId?: string;
  askingAgentDisplayName?: string;
  ownerAgentId?: string;
  attachments?: MessageAttachment[];
  timestamp?: string;
  createdAt?: string;
  requestedAt?: string;
  Timestamp?: string;
  CreatedAt?: string;
  RequestedAt?: string;
  optimisticId?: string;
  optimistic?: boolean;
  chatHistoryInputTokens?: number | null;
  chatHistoryInputTokenWarningThreshold?: number | null;
  warnForChatHistorySize?: boolean;
  chatHistoryInputTokensObservedAt?: string | null;
  chatHistoryInputTokensProvenance?: string | number | null;
  ChatHistoryInputTokensProvenance?: string | number | null;
}
export type AgentQuestionType = 'single' | 'multiple' | 'open';
export type PendingQuestionState = 'pending' | 'answered' | 'dismissed' | 'cancelled';
export interface AgentQuestionOption { label: string; description?: string | null }
export interface AgentQuestionItem {
  index: number;
  header: string;
  question: string;
  type: AgentQuestionType;
  options: AgentQuestionOption[];
  allowCustom: boolean;
}
export interface AgentQuestionPrompt {
  questionId: string;
  runId: string;
  questions: AgentQuestionItem[];
}
export interface AgentQuestionAnswer {
  questionIndex: number;
  selectedLabels: string[];
  customText?: string | null;
}
export interface QuestionSubmission {
  questionId: string;
  runId: string;
  answers: AgentQuestionAnswer[];
}
export interface QuestionControl { questionId: string; runId: string }
export interface PendingQuestion extends JsonRecord {
  questionId?: string;
  runId?: string;
  agentId?: string;
  ownerAgentId?: string;
  askingAgentId?: string;
  askingAgentDisplayName?: string;
  taskId?: string;
  createdAt?: string;
  state?: string | number;
  questions?: unknown[];
  prompt?: string | AgentQuestionPrompt;
  question?: string;
  options?: unknown[];
}
export type AgentTaskStatus = 'Backlog' | 'Todos' | 'Todo' | 'InProgress' | 'WaitingForInput' | 'Done' | 'Failed' | 'Configured';
export interface AgentTask extends JsonRecord {
  taskId?: string; id?: string; userId?: string; agentId?: string; title?: string; description?: string;
  status?: AgentTaskStatus | string; createdAt?: string; startedAt?: string | null; finishedAt?: string | null;
  runId?: string | null; resultSummary?: string | null; failureReason?: string | null; configuredArtifacts?: JsonRecord | null; error?: string;
}
export interface Workspace extends JsonRecord { workspaceId?: string; id?: string; name?: string; displayName?: string; enabled?: boolean; isRuntimePersonalVault?: boolean; IsRuntimePersonalVault?: boolean; rootKind?: string; readOnly?: boolean; canDelete?: boolean; canShare?: boolean; description?: string }
export interface WorkspaceEntry extends JsonRecord { path?: string; name?: string; isDirectory?: boolean; kind?: string; text?: string; content?: string; modifiedAt?: string | null; planId?: string; ownerUserId?: string; status?: string; canDelete?: boolean; canShare?: boolean; version?: string | null; truncated?: boolean }
export interface WorkspaceFolder extends JsonRecord { path?: string; name?: string; isDirectory?: boolean }
export interface WorkflowNode extends JsonRecord { nodeId: string; targetAgentId: string; task: string; dependsOn: string[]; continueOnFailure?: boolean; includeConversationHistory?: boolean }
export interface WorkflowNodeLayout extends JsonRecord { nodeId: string; x: number; y: number }
export interface WorkflowTemplate extends JsonRecord { templateId?: string; id?: string; ownerUserId?: string; ownerAgentId?: string; name?: string; shortName?: string; availability?: string; editability?: string; description?: string; finalNodeId?: string | null; outputNodeIds?: string[] | null; nodes?: WorkflowNode[]; layout?: WorkflowNodeLayout[]; createdAt?: string; updatedAt?: string }
export interface WorkflowRunNode extends JsonRecord { nodeId?: string; targetAgentId?: string; status?: string; childRunId?: string | null; finalText?: string | null; failureReason?: string | null }
export interface WorkflowRun extends JsonRecord { planId?: string; id?: string; templateId?: string; ownerAgentId?: string; ownerUserId?: string; status?: string; failureReason?: string | null; createdAt?: string; startedAt?: string | null; completedAt?: string | null; nodes?: WorkflowRunNode[] }
export type JobExecutionMode = 'Message' | 'DelegationTemplate';
export interface ScheduledJob extends JsonRecord { jobId?: string; id?: string; name?: string; description?: string; enabled?: boolean; agentId?: string; schedule?: string; cron?: string; timeZone?: string | null; timezone?: string | null; creatorUserId?: string | null; executionMode?: JobExecutionMode | string; delegationTemplateId?: string | null; message?: string; updatedAt?: string }
export interface DeletionReference extends JsonRecord { kind: string; resourceId: string; displayName: string; parentId?: string | null; parentDisplayName?: string | null; detail?: string | null }
export interface DeletionImpact extends JsonRecord { resourceType: string; resourceId: string; references: DeletionReference[]; hiddenReferenceCount: number; totalReferenceCount: number }
export interface Skill extends JsonRecord {
  name?: string;
  description?: string;
  markdown?: string;
  definition?: string;
  content?: string;
  ownerAgentId?: string | null;
  ownerUserId?: string | null;
  shortName?: string | null;
  synonyms?: string[] | null;
  availability?: 'User' | 'Global';
  editability?: 'User' | 'Global';
  agentAllowance?: 'AlwaysAllowed' | 'AllowanceRequired';
  skillType?: 'AgentSkill' | 'UserSkill';
  readOnly?: boolean;
}
export interface NotificationRecord extends JsonRecord { notificationId?: string; id?: string; title?: string; message?: string; source?: string; severity?: string; readAt?: string | null; isRead?: boolean; read?: boolean; createdAt?: string; agentId?: string; runId?: string; taskId?: string; planId?: string; templateId?: string; metadataJson?: string; metadata?: string | JsonRecord }
export interface UsageLimitStatus extends JsonRecord {
  currencyCode?: string;
  userId?: string;
  kind?: 'Unlimited' | 'Tokens' | 'Money' | string | number;
  tokenLimit?: number | null;
  moneyLimit?: number | null;
  periodStartUtc?: string;
  periodEndUtc?: string;
  nextAutomaticResetUtc?: string;
  lastManualResetAt?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  estimatedCost?: number;
  remainingTokens?: number | null;
  remainingAmount?: number | null;
  usageRatio?: number | null;
  state?: 'Unlimited' | 'Normal' | 'Warning' | 'Exceeded' | string | number;
  hasPartialCost?: boolean;
  isBlocked?: boolean;
  blocked?: boolean;
  remaining?: number;
  limit?: number;
  message?: string;
}
export interface MessageAttachment { attachmentId: string; kind: string; mediaType: string; base64Data: string; fileName: string; sizeBytes: number }
export interface MediaBlob { mediaType: string; base64Data: string; fileName?: string; sizeBytes: number }
export interface MutationRequest { id?: string | null; parentId?: string | null; body: JsonRecord }

export const asRecord = (value: unknown): JsonRecord => value && typeof value === 'object' ? value as JsonRecord : {};
export function asList<T>(value: unknown, ...keys: string[]): T[] {
  if (Array.isArray(value)) return value as T[];
  const record = asRecord(value);
  for (const key of keys) if (Array.isArray(record[key])) return record[key] as T[];
  return [];
}
export const idOf = (value: JsonRecord, ...keys: string[]) => keys.map((key) => value[key]).find((entry) => typeof entry === 'string') as string | undefined;
export const labelOf = (value: JsonRecord, fallback = t('Untitled')) => String(value.displayName ?? value.name ?? value.title ?? value.label ?? fallback);
export const errorOf = (value: unknown): AppError => {
  if (value instanceof Error) return { code: 'unexpected_error', message: localizedError('unexpected_error', value.message) };
  const record = asRecord(value);
  const result: AppError = {
    code: String(record.code ?? 'unexpected_error'),
    message: localizedError(String(record.code ?? 'unexpected_error'), typeof record.message === 'string' ? record.message : undefined, typeof record.status === 'number' ? record.status : undefined),
  };
  if (typeof record.status === 'number') result.status = record.status;
  if (typeof record.retryAfterSeconds === 'number') result.retryAfterSeconds = record.retryAfterSeconds;
  if (record.fieldErrors && typeof record.fieldErrors === 'object') result.fieldErrors = Object.fromEntries(Object.entries(record.fieldErrors).map(([field, errors]) => [field, Array.isArray(errors) ? errors.map((message) => localizedError('validation_error', String(message))) : [localizedError('validation_error')]]));
  return result;
};

export interface ChatSessionUsage extends StatisticsCostCoverage {
  inputTokens: number;
  outputTokens: number;
  estimatedCost: number;
  usageRecordCount: number;
  missingInputTokenRecordCount: number;
  missingOutputTokenRecordCount: number;
  firstActivityAt: string | null;
  lastActivityAt: string | null;
  usageRetentionDays: number;
}

export interface ChatSessionRecord {
  projectId?: string | null;
  chatSessionId: string;
  agentId: string;
  title: string;
  createdAt: string;
  lastActivityAt: string;
  isWorking: boolean;
  hasPendingQuestion: boolean;
}
export interface ChatSessionPage { items: ChatSessionRecord[]; nextCursor?: string | null }
export interface ChatNavigationGroup {
  groupKey: string; projectId: string | null; totalCount: number; matchingCount: number;
  collapsed: boolean | null; manualOrder: boolean; revision: number;
}
export interface ChatNavigationGroupUpdate { revision: number; collapsed?: boolean; resetOrder?: boolean }
export interface ChatNavigationMove { revision: number; chatSessionId: string; placement: 'up' | 'down' | 'before' | 'after'; targetChatSessionId?: string }
export interface ChatSessionListOptions { groupKey: string; search?: string; revision: number }
export interface ChatActivityStatus { state: 'idle' | 'waiting' | 'thinking' | 'tool'; runId?: string | null; toolName?: string | null; runCreatedAt?: string | null }

export interface PersonalVaultPreferences {
  instructionsMarkdown: string;
  defaultInboxFolder: string | null;
  templatesFolder: string | null;
  linkStyle: string;
}
export interface PersonalVaultPolicy {
  agentAccessMode: 'none' | 'readOnly' | 'readWrite';
  allowedWriteFolders: string[];
  deniedFolders: string[];
}
