import type { SaveWorkspaceNoteAsRequest, SaveNoteResult } from './noteExport';
import type { VaultPicture, PicturePage, PictureQuery } from './pictures';
import type { Project, ProjectWrite, ProjectSource, ProjectSourceAssignment, ProjectSearchResult, ProjectIndexStatus, ProjectNote, ProjectEmbeddingConfig, ProjectFolderStatus } from './projects';
import { t } from '../localization/translate';
import type { BillingCurrency } from '../types';
import type { LocalizationPreferences } from '../localization/preferences';
import type { BackendConnectionStatus, PersonalVaultPreferences, PersonalVaultPolicy } from '../types';
import type { ChatActivityStatus, ChatSessionRecord, ChatSessionPage, ChatSessionUsage, ChatNavigationGroup, ChatNavigationGroupUpdate, ChatNavigationMove, ChatSessionListOptions } from '../types';
import { invoke } from '@tauri-apps/api/core';
import { errorOf } from '../types';
import { apiOperationKinds } from './apiOperationKinds';
import { backendConnection, backendResource, backendUnavailableError, backendWritesBlocked, isTransportError } from './backendConnection';
import type { AdminApiRequest, AdminRun, AdminRunStep, AdminUser, Agent, AgentChannelBinding, AppError, ChatHistorySettingsRecord, ClientCompatibilityStatus, ComputeActivityInterval, ComputeActivityQuery, ComputeAlertListResponse, ComputeOverview, ComputeRangeQuery, ComputeTimeseriesPoint, CursorPage, DeadLetter, DeletionImpact, DownloadResult, DownloadWorkspaceNoteRequest, EmailAccountRecord, EmailPollingRecord, EmailRoutingRule, EmailTestResult, ExternalToolRuntimeRecord, JsonRecord, LegacyImportResult, McpServerRecord, MediaBlob, MessageAttachment, McpToolRecord, MonitoringSettingsRecord, MutationRequest, ProviderSettingsRecord, QuestionControl, QuestionSubmission, SessionSummary, StatisticsAgentUsage, StatisticsOverview, StatisticsProviderBudget, StatisticsProviderUsage, StatisticsRangeQuery, StatisticsTimePoint, StatisticsTimeseriesQuery, StatisticsUserUsage, TelegramChannelRecord, ToolRecord, UpdateStatus, UsageLimitStatus, UserAgentAssignments, UserWorkspaceProfile, WebSearchSettingsRecord, WorkflowRun, WorkspaceSettingsRecord } from '../types';
import type { AppEnvironment } from './environment';

export interface NativeNotificationRequest {
  notificationId: string;
  title: string;
  body: string;
}

export interface NativeNotificationClick {
  notificationId: string;
}

export interface OpenParrotApi {
  appEnvironment(): Promise<AppEnvironment>;
  initializeSession(): Promise<SessionSummary>;
  sessionSummary(): Promise<SessionSummary>;
  checkBackendConnection(baseUrl: string): Promise<BackendConnectionStatus>;
  compatibilityStatus(): Promise<ClientCompatibilityStatus>;
  checkClientCompatibility(baseUrl: string): Promise<ClientCompatibilityStatus>;
  clearCompatibilityForServerChange(): Promise<ClientCompatibilityStatus>;
  checkForUpdates(): Promise<UpdateStatus>;
  openReleaseDownload(url: string): Promise<void>;
  importLegacySession(): Promise<LegacyImportResult>;
  admin(request: AdminApiRequest): Promise<unknown>;
  uploadToolPackage(fileName: string, base64Data: string): Promise<unknown>;
  adminListAgents(): Promise<unknown>;
  adminGetAgent(agentId: string): Promise<Agent>;
  adminCreateAgent(agentId: string, body: JsonRecord): Promise<Agent>;
  adminUpdateAgent(agentId: string, body: JsonRecord): Promise<Agent>;
  adminDeleteAgent(agentId: string): Promise<unknown>;
  adminGetAgentMarkdown(agentId: string): Promise<unknown>;
  adminSaveAgentMarkdown(agentId: string, markdown: string): Promise<unknown>;
  adminGetWorkspaceSettings(): Promise<WorkspaceSettingsRecord>;
  adminSaveWorkspaceSettings(body: JsonRecord): Promise<WorkspaceSettingsRecord>;
  adminGetChatHistorySettings(): Promise<ChatHistorySettingsRecord>;
  adminSaveChatHistorySettings(body: JsonRecord): Promise<ChatHistorySettingsRecord>;
  adminGetBillingCurrency(): Promise<BillingCurrency>;
  adminChangeBillingCurrency(currencyCode: string, confirmAmountsUnchanged: boolean): Promise<BillingCurrency>;
  adminListProviders(): Promise<ProviderSettingsRecord[]>;
  adminSaveProvider(provider: string, body: JsonRecord): Promise<ProviderSettingsRecord>;
  adminDeleteProvider(provider: string): Promise<unknown>;
  adminRefreshProviderModels(provider: string): Promise<ProviderSettingsRecord>;
  adminListTools(): Promise<ToolRecord[]>;
  adminGetToolRuntime(toolName: string): Promise<ExternalToolRuntimeRecord | null>;
  adminSaveToolRuntime(toolName: string, body: JsonRecord): Promise<ExternalToolRuntimeRecord>;
  adminListUsers(): Promise<AdminUser[]>;
  adminCreateUser(body: JsonRecord): Promise<AdminUser>;
  adminUpdateUser(userId: string, body: JsonRecord): Promise<AdminUser>;
  adminDeleteUser(userId: string): Promise<unknown>;
  adminIssuePasswordReset(userId: string, body: JsonRecord): Promise<unknown>;
  adminGetUserAssignments(userId: string): Promise<UserAgentAssignments>;
  adminSaveUserAssignments(userId: string, agentIds: string[]): Promise<UserAgentAssignments>;
  adminGetUserUsage(userId: string): Promise<UsageLimitStatus>;
  adminSaveUserUsage(userId: string, body: JsonRecord): Promise<UsageLimitStatus>;
  adminResetUserUsage(userId: string): Promise<UsageLimitStatus>;
  adminListUserVaults(userId: string): Promise<UserWorkspaceProfile[]>;
  adminProbeUserVault(userId: string, workspaceId: string): Promise<unknown>;
  adminGetUserAgentMemory(agentId: string, userId: string): Promise<unknown>;
  adminSaveUserAgentMemory(agentId: string, userId: string, memory: string): Promise<unknown>;
  adminDeleteUserAgentMemory(agentId: string, userId: string): Promise<unknown>;
  adminListTelegramChannels(): Promise<TelegramChannelRecord[]>;
  adminSaveTelegramChannel(channelId: string, body: JsonRecord): Promise<TelegramChannelRecord>;
  adminDeleteTelegramChannel(channelId: string): Promise<unknown>;
  adminGetAgentTelegramBinding(agentId: string): Promise<AgentChannelBinding | null>;
  adminSaveAgentTelegramBinding(agentId: string, channelId: string, enabled: boolean): Promise<AgentChannelBinding>;
  adminDeleteAgentTelegramBinding(agentId: string): Promise<unknown>;
  adminListEmailAccounts(): Promise<EmailAccountRecord[]>;
  adminSaveEmailAccount(accountId: string, body: JsonRecord): Promise<EmailAccountRecord>;
  adminDeleteEmailAccount(accountId: string): Promise<unknown>;
  adminTestEmail(body: JsonRecord): Promise<EmailTestResult>;
  adminGetEmailPolling(accountId: string): Promise<EmailPollingRecord | null>;
  adminSaveEmailPolling(accountId: string, body: JsonRecord): Promise<EmailPollingRecord>;
  adminListEmailRules(accountId: string): Promise<EmailRoutingRule[]>;
  adminCreateEmailRule(accountId: string, body: JsonRecord): Promise<EmailRoutingRule>;
  adminUpdateEmailRule(accountId: string, ruleId: string, body: JsonRecord): Promise<EmailRoutingRule>;
  adminDeleteEmailRule(accountId: string, ruleId: string): Promise<unknown>;
  adminReorderEmailRules(accountId: string, orderedRuleIds: string[]): Promise<unknown>;
  adminGetSearchSettings(): Promise<WebSearchSettingsRecord>;
  adminSaveSearchSettings(body: JsonRecord): Promise<WebSearchSettingsRecord>;
  adminListMcpServers(): Promise<McpServerRecord[]>;
  adminListMcpTools(serverId: string): Promise<McpToolRecord[]>;
  adminDiscoverMcpTools(serverId: string): Promise<McpToolRecord[]>;
  adminApproveMcpTool(serverId: string, body: JsonRecord): Promise<McpToolRecord[]>;
  adminSaveMcpServer(serverId: string, body: JsonRecord): Promise<McpServerRecord>;
  adminDeleteMcpServer(serverId: string): Promise<unknown>;
  adminFetchUserAvatar(userId: string): Promise<MediaBlob>;
  adminUploadUserAvatar(userId: string, fileName: string, base64Data: string, crop: { cropX: number; cropY: number; cropSize: number }): Promise<AdminUser>;
  adminDeleteUserAvatar(userId: string): Promise<unknown>;
  adminUploadAgentAvatar(agentId: string, fileName: string, base64Data: string, crop: { cropX: number; cropY: number; cropSize: number }): Promise<Agent>;
  adminDeleteAgentAvatar(agentId: string): Promise<unknown>;
  readDroppedAvatarImage(path: string): Promise<MediaBlob>;
  adminGetStatisticsOverview(range: StatisticsRangeQuery): Promise<StatisticsOverview>;
  adminGetStatisticsProviders(range: StatisticsRangeQuery): Promise<StatisticsProviderUsage[]>;
  adminGetStatisticsAgents(range: StatisticsRangeQuery): Promise<StatisticsAgentUsage[]>;
  adminGetStatisticsUsers(range: StatisticsRangeQuery): Promise<StatisticsUserUsage[]>;
  adminGetStatisticsTimeseries(range: StatisticsTimeseriesQuery): Promise<StatisticsTimePoint[]>;
  adminGetStatisticsBudgets(): Promise<StatisticsProviderBudget[]>;
  adminGetComputeOverview(): Promise<ComputeOverview>;
  adminGetComputeTimeseries(query: ComputeRangeQuery): Promise<ComputeTimeseriesPoint[]>;
  adminGetComputeActivity(query: ComputeActivityQuery): Promise<CursorPage<ComputeActivityInterval>>;
  adminListComputeAlerts(unacknowledgedOnly?: boolean, limit?: number): Promise<ComputeAlertListResponse>;
  adminAcknowledgeComputeAlert(eventId: string): Promise<unknown>;
  adminGetMonitoringSettings(): Promise<MonitoringSettingsRecord>;
  adminSaveMonitoringSettings(body: JsonRecord): Promise<MonitoringSettingsRecord>;
  adminGetAgentRuntime(agentId: string): Promise<unknown>;
  adminListAgentRuns(agentId: string, limit?: number): Promise<AdminRun[]>;
  adminGetRun(runId: string): Promise<AdminRun>;
  adminGetRunSteps(runId: string): Promise<AdminRunStep[]>;
  adminGetWorkflowPlan(planId: string): Promise<WorkflowRun>;
  adminListDeadLetters(agentId?: string, limit?: number): Promise<DeadLetter[]>;
  adminReplayDeadLetter(id: string): Promise<unknown>;
  adminDeleteDeadLetter(id: string): Promise<unknown>;
  adminReplayDeadLetters(agentId?: string): Promise<unknown>;
  adminDeleteDeadLetters(agentId?: string): Promise<unknown>;
  exportAdminMarkdown(fileName: string, content: string): Promise<boolean>;
  login(request: { baseUrl: string; email: string; password: string }): Promise<SessionSummary>;
  requestPasswordReset(request: { baseUrl: string; email: string }): Promise<string>;
  redeemPasswordReset(request: { baseUrl: string; token: string; newPassword: string }): Promise<void>;
  logout(): Promise<SessionSummary>;
  deleteAccount(): Promise<SessionSummary>;
  listAgents(): Promise<unknown>;
  getAgent(agentId: string): Promise<unknown>;
  getAgentOrder(): Promise<string[]>;
  saveAgentOrder(order: string[]): Promise<void>;
  projectsForSource(path: string): Promise<Project[]>;
  listProjects(): Promise<Project[]>;
  getProject(projectId: string): Promise<Project>;
  createProject(body: ProjectWrite): Promise<Project>;
  updateProject(projectId: string, body: ProjectWrite): Promise<Project>;
  listProjectSources(projectId: string): Promise<ProjectSource[]>;
  linkProjectSource(projectId: string, path: string): Promise<unknown>;
  assignProjectSource(projectId: string, body: { path: string; operationId: string }): Promise<ProjectSourceAssignment>;
  unlinkProjectSource(projectId: string, path: string): Promise<unknown>;
  searchProject(projectId: string, query: string): Promise<ProjectSearchResult>;
  listProjectChats(projectId: string): Promise<ChatSessionRecord[]>;
  assignChatProject(agentId: string, chatSessionId: string, projectId: string | null): Promise<ChatSessionRecord>;
  saveProjectNote(projectId: string, body: ProjectNote): Promise<unknown>;
  projectIndex(projectId: string): Promise<ProjectIndexStatus>;
  reindexProject(projectId: string): Promise<unknown>;
  provisionProject(projectId: string): Promise<unknown>;
  projectFolder(projectId: string): Promise<ProjectFolderStatus>;
  getProjectEmbeddings(): Promise<ProjectEmbeddingConfig>;
  saveProjectEmbeddings(body: ProjectEmbeddingConfig): Promise<ProjectEmbeddingConfig>;
  testProjectEmbeddings(): Promise<{ dimensions: number; generation: string }>;
  listChatSessions(agentId: string, cursor?: string, options?: ChatSessionListOptions): Promise<ChatSessionPage>;
  getChatSession(agentId: string, chatSessionId: string): Promise<ChatSessionRecord>;
  listChatNavigation(agentId: string, search?: string): Promise<ChatNavigationGroup[]>;
  updateChatNavigation(agentId: string, groupKey: string, request: ChatNavigationGroupUpdate): Promise<ChatNavigationGroup>;
  moveChatNavigation(agentId: string, groupKey: string, request: ChatNavigationMove): Promise<ChatNavigationGroup>;
  createChatSession(agentId: string): Promise<ChatSessionRecord>;
  renameChatSession(agentId: string, chatSessionId: string, title: string): Promise<ChatSessionRecord>;
  deleteChatSession(agentId: string, chatSessionId: string): Promise<unknown>;
  getChatMessages(agentId: string, chatSessionId?: string, cursor?: string): Promise<unknown>;
  getChatActivity(agentId: string, chatSessionId: string): Promise<ChatActivityStatus>;
  getChatUsage(agentId: string, chatSessionId: string): Promise<ChatSessionUsage>;
  sendChatMessage(request: { agentId: string; chatSessionId?: string; message: string; attachments: MessageAttachment[] }): Promise<unknown>;
  clearChatHistory(agentId: string, chatSessionId?: string): Promise<unknown>;
  deleteChatMessagePair(agentId: string, chatSessionId: string, messageId: string): Promise<unknown>;
  startChatHistoryCompression(agentId: string, chatSessionId?: string): Promise<unknown>;
  getChatHistoryCompression(agentId: string, chatSessionId?: string): Promise<unknown>;
  getAgentMemory(agentId: string): Promise<unknown>;
  saveAgentMemory(agentId: string, memory: string): Promise<unknown>;
  listTasks(request: { userId?: string; agentId?: string }): Promise<unknown>;
  createTask(request: { userId?: string; body: JsonRecord }): Promise<unknown>;
  updateTask(taskId: string, request: { userId?: string; body: JsonRecord }): Promise<unknown>;
  deleteTask(taskId: string, userId?: string): Promise<unknown>;
  dispatchTask(taskId: string, userId?: string): Promise<unknown>;
  getPersonalVault(): Promise<UserWorkspaceProfile>;
  savePersonalVaultPreferences(body: PersonalVaultPreferences): Promise<UserWorkspaceProfile>;
  adminSaveVaultPreferences(userId: string, body: PersonalVaultPreferences): Promise<UserWorkspaceProfile>;
  adminSaveVaultPolicy(userId: string, body: PersonalVaultPolicy): Promise<UserWorkspaceProfile>;
  listWorkspaces(): Promise<unknown>;
  listWorkspaceEntries(workspaceId: string, path: string): Promise<unknown>;
  listWorkspaceFolders(workspaceId: string, search?: string, path?: string): Promise<unknown>;
  searchWorkspace(workspaceId: string, search: string, path: string): Promise<unknown>;
  previewWorkspaceEntry(workspaceId: string, path: string): Promise<unknown>;
  saveWorkspaceNoteAs(request: SaveWorkspaceNoteAsRequest): Promise<SaveNoteResult>;
  listPictures(request: PictureQuery): Promise<PicturePage>;
  pictureTags(workspaceId: string): Promise<string[]>;
  fetchPicture(workspaceId: string, fileName: string): Promise<MediaBlob>;
  uploadPicture(workspaceId: string, tags: string[]): Promise<VaultPicture | null>;
  updatePictureTags(workspaceId: string, fileName: string, tags: string[], expectedVersion: string): Promise<VaultPicture>;
  deletePicture(workspaceId: string, fileName: string): Promise<unknown>;
  downloadWorkspaceFile(workspaceId: string, path: string): Promise<DownloadResult>;
  downloadWorkspaceNote(request: DownloadWorkspaceNoteRequest): Promise<DownloadResult>;
  mutateWorkspaceEntry(workspaceId: string, action: string, body: JsonRecord): Promise<unknown>;
  listWorkflows(): Promise<unknown>;
  saveWorkflow(request: { templateId: string; body: JsonRecord }): Promise<unknown>;
  workflowDeletionImpact(workflowId: string): Promise<DeletionImpact>;
  deleteWorkflow(workflowId: string): Promise<unknown>;
  runWorkflow(workflowId: string, input?: string, executionAgentId?: string, workflowResultPlanId?: string): Promise<unknown>;
  invocationCatalog(agentId: string): Promise<unknown>;
  listWorkflowRuns(workflowId: string): Promise<unknown>;
  stopWorkflowRun(workflowId: string, runId: string): Promise<unknown>;
  listWorkflowResultShares(planId: string): Promise<unknown>;
  shareWorkflowResult(planId: string, recipientEmail: string): Promise<unknown>;
  revokeWorkflowResultShare(planId: string, granteeUserId: string): Promise<unknown>;
  deleteWorkflowResult(planId: string): Promise<unknown>;
  delegationTargets(agentId: string): Promise<unknown>;
  listJobs(request: { userId?: string }): Promise<unknown>;
  saveJob(userId: string | undefined, agentId: string, request: MutationRequest): Promise<unknown>;
  jobDeletionImpact(agentId: string, jobId: string): Promise<DeletionImpact>;
  deleteJob(userId: string | undefined, agentId: string, jobId: string): Promise<unknown>;
  listSkills(): Promise<unknown>;
  saveSkill(request: MutationRequest): Promise<unknown>;
  skillDeletionImpact(name: string): Promise<DeletionImpact>;
  deleteSkill(name: string): Promise<unknown>;
  getLocalization(): Promise<LocalizationPreferences | null>;
  saveLocalization(body: LocalizationPreferences, initializeOnly?: boolean): Promise<LocalizationPreferences>;
  getProfile(): Promise<unknown>;
  uploadAvatar(fileName: string, base64Data: string): Promise<unknown>;
  deleteAvatar(): Promise<unknown>;
  fetchMedia(path: string, fileName?: string): Promise<unknown>;
  usageLimit(): Promise<unknown>;
  listNotifications(): Promise<unknown>;
  markNotificationRead(notificationId: string): Promise<unknown>;
  markAllNotificationsRead(): Promise<unknown>;
  listPendingQuestions(): Promise<unknown>;
  answerQuestion(submission: QuestionSubmission): Promise<unknown>;
  skipQuestion(control: QuestionControl): Promise<unknown>;
  stopQuestion(control: QuestionControl): Promise<unknown>;
  showNativeNotification(request: NativeNotificationRequest): Promise<void>;
  selectAttachments(): Promise<MessageAttachment[]>;
}

const call = <T>(command: string, args?: Record<string, unknown>) => invoke<T>(command, args);

export const tauriApi: OpenParrotApi = {
  checkBackendConnection: (baseUrl) => call('check_backend_connection', { baseUrl }),
  appEnvironment: () => call('app_environment'),
  initializeSession: () => call('initialize_session'), sessionSummary: () => call('session_summary'),
  importLegacySession: () => call('import_legacy_session'),
  admin: (request) => call('admin_api', { request }),
  uploadToolPackage: (fileName, base64Data) => call('upload_tool_package', { fileName, base64Data }),
  adminListAgents: () => call('admin_api', { request: { operation: 'listAgents' } }),
  adminGetAgent: (id) => call('admin_api', { request: { operation: 'getAgent', id } }),
  adminCreateAgent: (id, body) => call('admin_api', { request: { operation: 'createAgent', id, body } }),
  adminUpdateAgent: (id, body) => call('admin_api', { request: { operation: 'updateAgent', id, body } }),
  adminDeleteAgent: (id) => call('admin_api', { request: { operation: 'deleteAgent', id } }),
  adminGetAgentMarkdown: (id) => call('admin_api', { request: { operation: 'getAgentMarkdown', id } }),
  adminSaveAgentMarkdown: (id, markdown) => call('admin_api', { request: { operation: 'saveAgentMarkdown', id, body: { markdown } } }),
  adminGetWorkspaceSettings: () => call('admin_api', { request: { operation: 'getWorkspaceSettings' } }),
  adminSaveWorkspaceSettings: (body) => call('admin_api', { request: { operation: 'saveWorkspaceSettings', body } }),
  adminGetChatHistorySettings: () => call('admin_api', { request: { operation: 'getChatHistorySettings' } }),
  adminSaveChatHistorySettings: (body) => call('admin_api', { request: { operation: 'saveChatHistorySettings', body } }),
  adminGetBillingCurrency: () => call('admin_api', { request: { operation: 'getBillingCurrency' } }),
  adminChangeBillingCurrency: (currencyCode, confirmAmountsUnchanged) => call('admin_api', { request: { operation: 'changeBillingCurrency', body: { currencyCode, confirmAmountsUnchanged } } }),
  adminListProviders: () => call('admin_api', { request: { operation: 'listProviders' } }),
  adminSaveProvider: (id, body) => call('admin_api', { request: { operation: 'saveProvider', id, body } }),
  adminDeleteProvider: (id) => call('admin_api', { request: { operation: 'deleteProvider', id } }),
  adminRefreshProviderModels: (id) => call('admin_api', { request: { operation: 'refreshProviderModels', id, body: {} } }),
  adminListTools: () => call('admin_api', { request: { operation: 'listTools' } }),
  adminGetToolRuntime: (id) => call('admin_api', { request: { operation: 'getToolRuntime', id } }),
  adminSaveToolRuntime: (id, body) => call('admin_api', { request: { operation: 'saveToolRuntime', id, body } }),
  adminListUsers: () => call('admin_api', { request: { operation: 'listUsers' } }),
  adminCreateUser: (body) => call('admin_api', { request: { operation: 'createUser', body } }),
  adminUpdateUser: (id, body) => call('admin_api', { request: { operation: 'updateUser', id, body } }),
  adminDeleteUser: (id) => call('admin_api', { request: { operation: 'deleteUser', id } }),
  adminIssuePasswordReset: (id, body) => call('admin_api', { request: { operation: 'issuePasswordReset', id, body } }),
  adminGetUserAssignments: (id) => call('admin_api', { request: { operation: 'getUserAssignments', id } }),
  adminSaveUserAssignments: (id, agentIds) => call('admin_api', { request: { operation: 'saveUserAssignments', id, body: { agentIds } } }),
  adminGetUserUsage: (id) => call('admin_api', { request: { operation: 'getUserUsage', id } }),
  adminSaveUserUsage: (id, body) => call('admin_api', { request: { operation: 'saveUserUsage', id, body } }),
  adminResetUserUsage: (id) => call('admin_api', { request: { operation: 'resetUserUsage', id, body: {} } }),
  adminListUserVaults: (id) => call('admin_api', { request: { operation: 'listUserVaults', id } }),
  adminProbeUserVault: (id, workspaceId) => call('admin_api', { request: { operation: 'probeUserVaultPath', id, body: { workspaceId } } }),
  adminGetUserAgentMemory: (id, secondaryId) => call('admin_api', { request: { operation: 'getUserAgentMemory', id, secondaryId } }),
  adminSaveUserAgentMemory: (id, secondaryId, memory) => call('admin_api', { request: { operation: 'saveUserAgentMemory', id, secondaryId, body: { content: memory, mode: 'replace' } } }),
  adminDeleteUserAgentMemory: (id, secondaryId) => call('admin_api', { request: { operation: 'deleteUserAgentMemory', id, secondaryId } }),
  adminListTelegramChannels: () => call('admin_api', { request: { operation: 'listTelegramChannels' } }),
  adminSaveTelegramChannel: (id, body) => call('admin_api', { request: { operation: 'saveTelegramChannel', id, body } }),
  adminDeleteTelegramChannel: (id) => call('admin_api', { request: { operation: 'deleteTelegramChannel', id } }),
  adminGetAgentTelegramBinding: (id) => call('admin_api', { request: { operation: 'getAgentTelegramBinding', id } }),
  adminSaveAgentTelegramBinding: (id, channelId, enabled) => call('admin_api', { request: { operation: 'saveAgentTelegramBinding', id, body: { channelId, enabled } } }),
  adminDeleteAgentTelegramBinding: (id) => call('admin_api', { request: { operation: 'deleteAgentTelegramBinding', id } }),
  adminListEmailAccounts: () => call('admin_api', { request: { operation: 'listEmailAccounts' } }),
  adminSaveEmailAccount: (id, body) => call('admin_api', { request: { operation: 'saveEmailAccount', id, body } }),
  adminDeleteEmailAccount: (id) => call('admin_api', { request: { operation: 'deleteEmailAccount', id } }),
  adminTestEmail: (body) => call('admin_api', { request: { operation: 'testEmail', body } }),
  adminGetEmailPolling: (id) => call('admin_api', { request: { operation: 'getEmailPolling', id } }),
  adminSaveEmailPolling: (id, body) => call('admin_api', { request: { operation: 'saveEmailPolling', id, body } }),
  adminListEmailRules: (id) => call('admin_api', { request: { operation: 'listEmailRules', id } }),
  adminCreateEmailRule: (id, body) => call('admin_api', { request: { operation: 'createEmailRule', id, body } }),
  adminUpdateEmailRule: (id, secondaryId, body) => call('admin_api', { request: { operation: 'updateEmailRule', id, secondaryId, body } }),
  adminDeleteEmailRule: (id, secondaryId) => call('admin_api', { request: { operation: 'deleteEmailRule', id, secondaryId } }),
  adminReorderEmailRules: (id, orderedRuleIds) => call('admin_api', { request: { operation: 'reorderEmailRules', id, body: { orderedRuleIds } } }),
  adminGetSearchSettings: () => call('admin_api', { request: { operation: 'getSearchSettings' } }),
  adminSaveSearchSettings: (body) => call('admin_api', { request: { operation: 'saveSearchSettings', body } }),
  adminListMcpTools: (id) => call('admin_api', { request: { operation: 'listMcpTools', id } }),
  adminDiscoverMcpTools: (id) => call('admin_api', { request: { operation: 'discoverMcpTools', id, body: {} } }),
  adminApproveMcpTool: (id, body) => call('admin_api', { request: { operation: 'approveMcpTool', id, body } }),
  adminListMcpServers: () => call('admin_api', { request: { operation: 'listMcpServers' } }),
  adminSaveMcpServer: (id, body) => call('admin_api', { request: { operation: 'saveMcpServer', id, body } }),
  adminDeleteMcpServer: (id) => call('admin_api', { request: { operation: 'deleteMcpServer', id } }),
  adminFetchUserAvatar: (userId) => call('fetch_admin_user_avatar', { userId }),
  adminUploadUserAvatar: (userId, fileName, base64Data, crop) => call('upload_admin_user_avatar', { userId, fileName, base64Data, ...crop }),
  adminDeleteUserAvatar: (userId) => call('delete_admin_user_avatar', { userId }),
  adminUploadAgentAvatar: (agentId, fileName, base64Data, crop) => call('upload_admin_agent_avatar', { agentId, fileName, base64Data, ...crop }),
  adminDeleteAgentAvatar: (agentId) => call('delete_admin_agent_avatar', { agentId }),
  readDroppedAvatarImage: (path) => call('read_dropped_avatar_image', { path }),
  adminGetStatisticsOverview: (query) => call('admin_api', { request: { operation: 'statisticsOverview', query } }),
  adminGetStatisticsProviders: (query) => call('admin_api', { request: { operation: 'statisticsProviders', query } }),
  adminGetStatisticsAgents: (query) => call('admin_api', { request: { operation: 'statisticsAgents', query } }),
  adminGetStatisticsUsers: (query) => call('admin_api', { request: { operation: 'statisticsUsers', query } }),
  adminGetStatisticsTimeseries: (query) => call('admin_api', { request: { operation: 'statisticsTimeseries', query } }),
  adminGetStatisticsBudgets: () => call('admin_api', { request: { operation: 'statisticsBudgets' } }),
  adminGetComputeOverview: () => call('admin_api', { request: { operation: 'computeOverview' } }),
  adminGetComputeTimeseries: (query) => call('admin_api', { request: { operation: 'computeTimeseries', query } }),
  adminGetComputeActivity: (query) => call('admin_api', { request: { operation: 'computeActivity', query } }),
  adminListComputeAlerts: (unacknowledgedOnly = false, limit = 100) => call('admin_api', { request: { operation: 'computeAlerts', query: { unacknowledgedOnly: String(unacknowledgedOnly), limit: String(limit) } } }),
  adminAcknowledgeComputeAlert: (id) => call('admin_api', { request: { operation: 'acknowledgeComputeAlert', id, body: {} } }),
  adminGetMonitoringSettings: () => call('admin_api', { request: { operation: 'getMonitoringSettings' } }),
  adminSaveMonitoringSettings: (body) => call('admin_api', { request: { operation: 'saveMonitoringSettings', body } }),
  adminGetAgentRuntime: (id) => call('admin_api', { request: { operation: 'getAgentRuntime', id } }),
  adminListAgentRuns: (id, limit = 20) => call('admin_api', { request: { operation: 'listAgentRuns', id, query: { limit: String(limit) } } }),
  adminGetRun: (id) => call('admin_api', { request: { operation: 'getRun', id } }),
  adminGetRunSteps: (id) => call('admin_api', { request: { operation: 'getRunSteps', id } }),
  adminGetWorkflowPlan: (planId) => call('admin_get_workflow_plan', { planId }),
  adminListDeadLetters: (agentId, limit = 50) => call('admin_api', { request: { operation: 'listDeadLetters', query: { ...(agentId ? { agentId } : {}), limit: String(limit) } } }),
  adminReplayDeadLetter: (id) => call('admin_api', { request: { operation: 'replayDeadLetter', id } }),
  adminDeleteDeadLetter: (id) => call('admin_api', { request: { operation: 'deleteDeadLetter', id } }),
  adminReplayDeadLetters: (agentId) => call('admin_api', { request: { operation: 'replayDeadLetters', query: agentId ? { agentId } : {} } }),
  adminDeleteDeadLetters: (agentId) => call('admin_api', { request: { operation: 'deleteDeadLetters', query: agentId ? { agentId } : {} } }),
  exportAdminMarkdown: (fileName, content) => call('export_admin_markdown', { fileName, content }),
  compatibilityStatus: () => call('compatibility_status'), checkClientCompatibility: (baseUrl) => call('check_client_compatibility', { baseUrl }), clearCompatibilityForServerChange: () => call('clear_compatibility_for_server_change'), checkForUpdates: () => call('check_for_updates'), openReleaseDownload: (url) => call('open_release_download', { url }),
  login: (request) => call('login', { request }), requestPasswordReset: (request) => call('request_password_reset', { request }), redeemPasswordReset: (request) => call('redeem_password_reset', { request }), logout: () => call('logout'), deleteAccount: () => call('delete_account'),
  listAgents: () => call('list_agents'), getAgent: (agentId) => call('get_agent', { agentId }), getAgentOrder: () => call('get_agent_order'), saveAgentOrder: (order) => call('save_agent_order', { order }),
  projectsForSource: (path) => call('project_request', { request: { action: 'membership', path } }),
  listProjects: () => call('project_request', { request: { action: 'list' } }),
  getProject: (projectId) => call('project_request', { request: { action: 'get', projectId } }),
  createProject: (body) => call('project_request', { request: { action: 'create', body } }),
  updateProject: (projectId, body) => call('project_request', { request: { action: 'update', projectId, body } }),
  listProjectSources: (projectId) => call('project_request', { request: { action: 'sources', projectId } }),
  linkProjectSource: (projectId, path) => call('project_request', { request: { action: 'link', projectId, body: { path } } }),
  assignProjectSource: (projectId, body) => call('project_request', { request: { action: 'assignSource', projectId, body } }),
  unlinkProjectSource: (projectId, path) => call('project_request', { request: { action: 'unlink', projectId, path } }),
  searchProject: (projectId, query) => call('project_request', { request: { action: 'search', projectId, body: { query } } }),
  listProjectChats: (projectId) => call('project_request', { request: { action: 'chats', projectId } }),
  assignChatProject: (agentId, chatSessionId, projectId) => call('project_request', { request: { action: 'assign', agentId, chatSessionId, projectId } }),
  saveProjectNote: (projectId, body) => call('project_request', { request: { action: 'note', projectId, body } }),
  projectIndex: (projectId) => call('project_request', { request: { action: 'index', projectId } }),
  reindexProject: (projectId) => call('project_request', { request: { action: 'reindex', projectId } }),
  provisionProject: (projectId) => call('project_request', { request: { action: 'provision', projectId } }),
  projectFolder: (projectId) => call('project_request', { request: { action: 'folder', projectId } }),
  getProjectEmbeddings: () => call('project_request', { request: { action: 'embeddings' } }),
  saveProjectEmbeddings: (body) => call('project_request', { request: { action: 'saveEmbeddings', body } }),
  testProjectEmbeddings: () => call('project_request', { request: { action: 'testEmbeddings' } }),
  listChatSessions: (agentId, cursor, options) => call('list_chat_sessions', { agentId, cursor, options }),
  getChatSession: (agentId, chatSessionId) => call('get_chat_session', { agentId, chatSessionId }),
  listChatNavigation: (agentId, search) => call('list_chat_navigation', { agentId, search }),
  updateChatNavigation: (agentId, groupKey, request) => call('update_chat_navigation', { agentId, groupKey, request }),
  moveChatNavigation: (agentId, groupKey, request) => call('move_chat_navigation', { agentId, groupKey, request }),
  createChatSession: (agentId) => call('create_chat_session', { agentId }),
  renameChatSession: (agentId, chatSessionId, title) => call('rename_chat_session', { agentId, chatSessionId, title }),
  deleteChatSession: (agentId, chatSessionId) => call('delete_chat_session', { agentId, chatSessionId }),
  getChatMessages: (agentId, chatSessionId, cursor) => call('get_chat_messages', { agentId, chatSessionId, cursor }), sendChatMessage: (request) => call('send_chat_message', { request }), clearChatHistory: (agentId, chatSessionId) => call('clear_chat_history', { agentId, chatSessionId }), deleteChatMessagePair: (agentId, chatSessionId, messageId) => call('delete_chat_message_pair', { agentId, chatSessionId, messageId }), startChatHistoryCompression: (agentId, chatSessionId) => call('start_chat_history_compression', { agentId, chatSessionId }), getChatHistoryCompression: (agentId, chatSessionId) => call('get_chat_history_compression', { agentId, chatSessionId }),
  getChatActivity: (agentId, chatSessionId) => call('get_chat_activity', { agentId, chatSessionId }),
  getChatUsage: (agentId, chatSessionId) => call('get_chat_usage', { agentId, chatSessionId }),
  getAgentMemory: (agentId) => call('get_agent_memory', { agentId }), saveAgentMemory: (agentId, memory) => call('save_agent_memory', { agentId, memory }),
  listTasks: (request) => call('list_tasks', { request }), createTask: (request) => call('create_task', { request }), updateTask: (taskId, request) => call('update_task', { taskId, request }), deleteTask: (taskId, userId) => call('delete_task', { taskId, request: { userId } }), dispatchTask: (taskId, userId) => call('dispatch_task', { taskId, request: { userId } }),
  getPersonalVault: () => call('get_personal_vault'),
  savePersonalVaultPreferences: (body) => call('save_personal_vault_preferences', { body }),
  adminSaveVaultPreferences: (id, body) => call('admin_api', { request: { operation: 'saveVaultPreferences', id, body } }),
  adminSaveVaultPolicy: (id, body) => call('admin_api', { request: { operation: 'saveVaultPolicy', id, body } }),
  listWorkspaces: () => call('list_workspaces'),
  saveWorkspaceNoteAs: (request) => call('save_workspace_note_as', { request }),
  listPictures: (request) => call('list_pictures', { request }),
  pictureTags: (workspaceId) => call('picture_tags', { workspaceId }),
  fetchPicture: (workspaceId, fileName) => call('fetch_picture', { workspaceId, fileName }),
  uploadPicture: (workspaceId, tags) => call('upload_picture', { workspaceId, tags }),
  updatePictureTags: (workspaceId, fileName, tags, expectedVersion) => call('update_picture_tags', { workspaceId, fileName, tags, expectedVersion }),
  deletePicture: (workspaceId, fileName) => call('delete_picture', { workspaceId, fileName }),
  listWorkspaceEntries: (workspaceId, path) => call('list_workspace_entries', { workspaceId, path }), listWorkspaceFolders: (workspaceId, search, path) => call('list_workspace_folders', { workspaceId, search, path }), searchWorkspace: (workspaceId, search, path) => call('search_workspace', { workspaceId, search, path }), previewWorkspaceEntry: (workspaceId, path) => call('preview_workspace_entry', { workspaceId, path }), downloadWorkspaceFile: (workspaceId, path) => call('download_workspace_file', { workspaceId, path }), downloadWorkspaceNote: (request) => call('download_workspace_note', { request }), mutateWorkspaceEntry: (workspaceId, action, body) => call('mutate_workspace_entry', { workspaceId, action, body }),
  listWorkflows: () => call('list_workflows'), invocationCatalog: (agentId) => call('invocation_catalog', { agentId }), saveWorkflow: (request) => call('save_workflow', { request }), workflowDeletionImpact: (workflowId) => call('workflow_deletion_impact', { workflowId }), deleteWorkflow: (workflowId) => call('delete_workflow', { workflowId }), runWorkflow: (workflowId, input, executionAgentId, workflowResultPlanId) => call('run_workflow', { workflowId, input, executionAgentId, workflowResultPlanId }), listWorkflowRuns: (workflowId) => call('list_workflow_runs', { workflowId }), stopWorkflowRun: (workflowId, runId) => call('stop_workflow_run', { workflowId, runId }), delegationTargets: (agentId) => call('delegation_targets', { agentId }),
  listWorkflowResultShares: (planId) => call('list_workflow_result_shares', { planId }), shareWorkflowResult: (planId, recipientEmail) => call('share_workflow_result', { planId, recipientEmail }), revokeWorkflowResultShare: (planId, granteeUserId) => call('revoke_workflow_result_share', { planId, granteeUserId }), deleteWorkflowResult: (planId) => call('delete_workflow_result', { planId }),
  listJobs: (request) => call('list_jobs', { request }), saveJob: (userId, agentId, request) => call('save_job', { userId, agentId, request }), jobDeletionImpact: (agentId, jobId) => call('job_deletion_impact', { agentId, jobId }), deleteJob: (userId, agentId, jobId) => call('delete_job', { userId, agentId, jobId }),
  listSkills: () => call('list_skills'), saveSkill: (request) => call('save_skill', { request }), skillDeletionImpact: (name) => call('skill_deletion_impact', { name }), deleteSkill: (name) => call('delete_skill', { name }),
  getLocalization: () => call('get_localization'),
  saveLocalization: (body, initializeOnly = false) => call('save_localization', { body, initializeOnly }),
  getProfile: () => call('get_profile'), uploadAvatar: (fileName, base64Data) => call('upload_avatar', { fileName, base64Data }), deleteAvatar: () => call('delete_avatar'), fetchMedia: (path, fileName) => call('fetch_media', { path, fileName }),
  usageLimit: () => call('usage_limit'), listNotifications: () => call('list_notifications'), markNotificationRead: (notificationId) => call('mark_notification_read', { notificationId }), markAllNotificationsRead: () => call('mark_all_notifications_read'),
  listPendingQuestions: () => call('list_pending_questions'), answerQuestion: (submission) => call('answer_question', { submission }), skipQuestion: (control) => call('skip_question', { control }), stopQuestion: (control) => call('stop_question', { control }),
  showNativeNotification: (request) => call('show_native_notification', { request }),
  selectAttachments: () => call('select_attachments'),
};

export type PlatformApi = Pick<OpenParrotApi,
  'appEnvironment' | 'showNativeNotification' | 'selectAttachments' | 'downloadWorkspaceNote' | 'exportAdminMarkdown'
>;

export type OpenParrotDesktopApi = Pick<OpenParrotApi,
  | 'saveWorkspaceNoteAs' | 'listPictures' | 'pictureTags' | 'fetchPicture' | 'uploadPicture' | 'updatePictureTags' | 'deletePicture'
  | 'admin' | 'adminListAgents' | 'adminGetAgent' | 'adminCreateAgent' | 'adminUpdateAgent' | 'adminDeleteAgent'
  | 'adminGetAgentMarkdown' | 'adminSaveAgentMarkdown' | 'adminGetWorkspaceSettings' | 'adminSaveWorkspaceSettings'
  | 'adminGetBillingCurrency' | 'adminChangeBillingCurrency'
  | 'adminGetChatHistorySettings' | 'adminSaveChatHistorySettings' | 'adminListProviders' | 'adminSaveProvider'
  | 'adminDeleteProvider' | 'adminRefreshProviderModels' | 'adminListTools' | 'adminGetToolRuntime'
  | 'adminSaveToolRuntime' | 'adminListUsers' | 'adminCreateUser' | 'adminUpdateUser' | 'adminDeleteUser'
  | 'adminIssuePasswordReset' | 'adminGetUserAssignments' | 'adminSaveUserAssignments' | 'adminGetUserUsage'
  | 'adminSaveUserUsage' | 'adminResetUserUsage' | 'adminListUserVaults' | 'adminSaveVaultPreferences' | 'adminSaveVaultPolicy'
  | 'adminProbeUserVault'
  | 'adminGetUserAgentMemory' | 'adminSaveUserAgentMemory' | 'adminDeleteUserAgentMemory'
  | 'adminListTelegramChannels' | 'adminSaveTelegramChannel' | 'adminDeleteTelegramChannel'
  | 'adminGetAgentTelegramBinding' | 'adminSaveAgentTelegramBinding' | 'adminDeleteAgentTelegramBinding'
  | 'adminListEmailAccounts' | 'adminSaveEmailAccount' | 'adminDeleteEmailAccount' | 'adminTestEmail'
  | 'adminGetEmailPolling' | 'adminSaveEmailPolling' | 'adminListEmailRules' | 'adminCreateEmailRule'
  | 'adminUpdateEmailRule' | 'adminDeleteEmailRule' | 'adminReorderEmailRules' | 'adminGetSearchSettings'
  | 'adminListMcpTools' | 'adminDiscoverMcpTools' | 'adminApproveMcpTool'
  | 'adminSaveSearchSettings' | 'adminListMcpServers' | 'adminSaveMcpServer' | 'adminDeleteMcpServer'
  | 'adminFetchUserAvatar' | 'adminUploadUserAvatar' | 'adminDeleteUserAvatar' | 'adminUploadAgentAvatar'
  | 'adminDeleteAgentAvatar' | 'readDroppedAvatarImage' | 'adminGetStatisticsOverview' | 'adminGetStatisticsProviders'
  | 'adminGetStatisticsAgents' | 'adminGetStatisticsUsers' | 'adminGetStatisticsTimeseries' | 'adminGetStatisticsBudgets'
  | 'adminGetComputeOverview' | 'adminGetComputeTimeseries' | 'adminGetComputeActivity' | 'adminListComputeAlerts'
  | 'adminAcknowledgeComputeAlert' | 'adminGetMonitoringSettings' | 'adminSaveMonitoringSettings'
  | 'adminGetAgentRuntime' | 'adminListAgentRuns' | 'adminGetRun' | 'adminGetRunSteps' | 'adminGetWorkflowPlan'
  | 'adminListDeadLetters' | 'adminReplayDeadLetter' | 'adminDeleteDeadLetter' | 'adminReplayDeadLetters'
  | 'adminDeleteDeadLetters' | 'saveWorkflow' | 'workflowDeletionImpact' | 'deleteWorkflow'
  | 'listWorkflowRuns' | 'stopWorkflowRun' | 'delegationTargets'
  | 'saveSkill' | 'skillDeletionImpact' | 'deleteSkill'
>;

export type OpenParrotCoreApi = Omit<OpenParrotApi, keyof PlatformApi | keyof OpenParrotDesktopApi>;

let activeApi: OpenParrotApi = tauriApi;
type AuthenticationExpiryListener = (error: AppError) => void;
const authenticationExpiryListeners = new Set<AuthenticationExpiryListener>();
const wrappedMethods = new Map<PropertyKey, (...args: unknown[]) => Promise<unknown>>();

export const subscribeToAuthenticationExpiry = (listener: AuthenticationExpiryListener) => {
  authenticationExpiryListeners.add(listener);
  return () => { authenticationExpiryListeners.delete(listener); };
};

const reportAuthenticationExpiry = (reason: unknown) => {
  const error = errorOf(reason);
  if (error.code !== 'session_expired' && error.code !== 'not_authenticated') return;
  for (const listener of authenticationExpiryListeners) listener(error);
};

export const api = new Proxy({} as OpenParrotApi, {
  get: (_, key) => {
    let wrapped = wrappedMethods.get(key);
    if (!wrapped) {
      wrapped = async (...args: unknown[]) => {
        let kind: string = apiOperationKinds[key as keyof OpenParrotApi];
        const methodName = key === 'admin' ? String((args[0] as AdminApiRequest)?.operation ?? '') : String(key);
        if (key === 'admin') kind = /^(get|list|statistics|compute|deletionImpact)/.test(methodName) ? 'read' : 'write';
        const remote = kind === 'read' || kind === 'write';
        const selectedAuthRequest = ['login', 'requestPasswordReset', 'redeemPasswordReset'].includes(String(key))
          && (args[0] as { baseUrl?: string })?.baseUrl === backendConnection.getSnapshot().baseUrl;
        if (remote && (backendConnection.getSnapshot().state === 'unreachable' || (kind === 'write' && backendWritesBlocked()))) throw backendUnavailableError();
        const ticket = backendConnection.begin();
        const resource = kind === 'read' ? `${methodName}:${JSON.stringify(args)}` : backendResource(methodName, args);
        try {
          const method = activeApi[key as keyof OpenParrotApi] as (...values: unknown[]) => Promise<unknown>;
          const result = await method.apply(activeApi, args);
          if ((remote || selectedAuthRequest) && !backendConnection.current(ticket)) throw { code: 'stale_session', get message() { return t("This request belongs to a previous session."); } };
          if (kind === 'read') {
            backendConnection.success(resource, ticket);
            backendConnection.success(backendResource(methodName, args), ticket);
          }
          if (selectedAuthRequest) backendConnection.success('authentication', ticket);
          return result;
        } catch (reason) {
          if (!backendConnection.current(ticket)) throw { code: 'stale_session', get message() { return t("This request belongs to a previous session."); } };
          const error = errorOf(reason);
          if (remote) backendConnection.failure(resource, error, ticket);
          if (selectedAuthRequest) backendConnection.failure('authentication', error, ticket);
          reportAuthenticationExpiry(reason);
          if (kind === 'write' && (isTransportError(error) || (error.status ?? 0) >= 500)) {
            throw { ...error, code: 'outcome_unknown', get message() { return t("The connection failed before this action could be confirmed. It may already have completed. Check the refreshed server state before trying again."); } };
          }
          throw reason;
        }
      };
      wrappedMethods.set(key, wrapped);
    }
    return wrapped;
  },
});
let implementationGeneration = 0;
export const installApi = (implementation: OpenParrotApi) => { activeApi = implementation; backendConnection.select(`api-${++implementationGeneration}`); };
