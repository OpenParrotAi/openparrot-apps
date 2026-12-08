import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 3_000, refetchOnWindowFocus: true, refetchOnReconnect: true },
    mutations: { retry: false, networkMode: 'always' },
  },
});

export const queryKeys = {
  agents: ['agents'] as const, adminAgents: ['admin', 'agents'] as const, agentOrder: ['agent-order'] as const, messages: (agentId: string, chatSessionId?: string, userId?: string) => chatSessionId === undefined ? ['messages', agentId] as const : ['messages', agentId, chatSessionId, userId ?? null] as const,
  chatUsage: (agentId: string, chatSessionId: string, accountKey: string) => ['chat-usage', accountKey, agentId, chatSessionId] as const,
  chatActivity: (agentId: string, chatSessionId: string, accountKey: string) => ['chat-activity', accountKey, agentId, chatSessionId] as const,
  tasks: (userId?: string, agentId?: string | null) => ['tasks', userId ?? null, agentId ?? null] as const, workspaces: ['workspaces'] as const, workspaceEntries: (id: string, path: string, search = '') => ['workspaceEntries', id, path, search] as const,
  workflows: ['workflows'] as const, jobs: (userId?: string) => ['jobs', userId ?? null] as const, skills: ['skills'] as const,
  invocationCatalog: (agentId?: string | null) => agentId ? ['invocation-catalog', agentId] as const : ['invocation-catalog'] as const,
  delegationTargets: (agentId?: string | null) => agentId ? ['delegation-targets', agentId] as const : ['delegation-targets'] as const,
  adminAgentRuntime: (agentId: string) => ['admin', 'runtime', agentId] as const,
  profile: ['profile'] as const, userAvatar: (userId?: string | null) => ['user-avatar', userId ?? null] as const,
  usage: ['usage'] as const, notifications: ['notifications'] as const, questions: ['questions'] as const,
  questionResolutions: ['question-resolutions'] as const,
};

export async function invalidateAgentDependentQueries(client: QueryClient, agentId: string) {
  await Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.agents }),
    client.invalidateQueries({ queryKey: queryKeys.adminAgents }),
    client.invalidateQueries({ queryKey: queryKeys.invocationCatalog() }),
    client.invalidateQueries({ queryKey: queryKeys.delegationTargets() }),
    client.invalidateQueries({ queryKey: queryKeys.adminAgentRuntime(agentId) }),
  ]);
}
