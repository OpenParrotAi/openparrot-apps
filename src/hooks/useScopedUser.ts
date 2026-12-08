import { useEffect, useMemo } from 'react';
import { useLocalStorage } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { api } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { useAppEnvironment } from '../lib/environment';
import { asList, idOf, type AdminUser, type Agent, type UserAgentAssignments } from '../types';

export function useScopedUser() {
  const { session } = useAuth();
  const { environment } = useAppEnvironment();
  const currentUserId = session?.userId ?? '';
  const isAdmin = session?.role?.toLowerCase() === 'admin' && environment?.capabilities.admin !== false;
  const [storedUserId, setUserId] = useLocalStorage({ key: 'openparrot-admin-user-scope', defaultValue: currentUserId });
  const userId = isAdmin ? storedUserId || currentUserId : currentUserId;
  const usersQuery = useQuery({ queryKey: ['admin', 'scope-users'], queryFn: api.adminListUsers, enabled: isAdmin });
  const users = useMemo(() => isAdmin ? asList<AdminUser>(usersQuery.data, 'users', 'items') : [], [isAdmin, usersQuery.data]);

  useEffect(() => {
    if (currentUserId && storedUserId !== userId) setUserId(userId);
  }, [currentUserId, setUserId, storedUserId, userId]);
  useEffect(() => {
    if (isAdmin && usersQuery.isSuccess && userId && !users.some((user) => user.userId === userId)) setUserId(currentUserId);
  }, [currentUserId, isAdmin, setUserId, userId, users, usersQuery.isSuccess]);

  const assignmentsQuery = useQuery({
    queryKey: ['admin', 'scope-assignments', userId],
    queryFn: () => api.adminGetUserAssignments(userId),
    enabled: isAdmin && Boolean(userId),
  });
  const allAgentsQuery = useQuery({
    queryKey: queryKeys.adminAgents,
    queryFn: api.adminListAgents,
    enabled: isAdmin,
  });
  const ownAgentsQuery = useQuery({ queryKey: queryKeys.agents, queryFn: api.listAgents, enabled: !isAdmin });
  const allAgents = asList<Agent>(isAdmin ? allAgentsQuery.data : ownAgentsQuery.data, 'agents', 'items');
  const assigned = new Set((assignmentsQuery.data as UserAgentAssignments | undefined)?.agentIds ?? []);
  const agents = allAgents.filter((agent) => {
    const eligible = !agent.kind || agent.kind === 'UserAgent';
    return eligible && (!isAdmin || assigned.has(idOf(agent, 'agentId', 'id') ?? ''));
  });

  return {
    session,
    isAdmin,
    currentUserId,
    userId,
    setUserId,
    users,
    currentUser: users.find((user) => user.userId === userId),
    agents,
    assignments: assignmentsQuery.data as UserAgentAssignments | undefined,
    isLoading: usersQuery.isLoading || assignmentsQuery.isLoading || allAgentsQuery.isLoading || ownAgentsQuery.isLoading,
    isFetching: usersQuery.isFetching || assignmentsQuery.isFetching || allAgentsQuery.isFetching || ownAgentsQuery.isFetching,
    refresh: () => Promise.all(isAdmin
      ? [usersQuery.refetch(), assignmentsQuery.refetch(), allAgentsQuery.refetch()]
      : [ownAgentsQuery.refetch()]),
    error: usersQuery.error ?? assignmentsQuery.error ?? allAgentsQuery.error ?? ownAgentsQuery.error,
  };
}
