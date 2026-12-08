import { useState } from 'react';
import { Button, Modal, Select, Stack, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/ipc';
import { errorOf, type ChatSessionRecord } from '../types';
import { notifications } from '../lib/notifications';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from './BackendAction';
import { ProjectBadge } from './ProjectBadge';
import { projectNameComparator } from '../lib/projects';
import { ErrorState, LoadingState } from './States';

function useChatProjectAssignment(agentId: string, chatSessionId: string, onSuccess?: () => void) {
  const client = useQueryClient();
  return useMutation({ mutationFn: (projectId: string | null) => api.assignChatProject(agentId, chatSessionId, projectId), onSuccess: async () => {
    await Promise.all([client.invalidateQueries({ queryKey: ['chat-sessions'] }), client.invalidateQueries({ queryKey: ['project-chats'] })]);
    onSuccess?.();
  }, onError: (e) => notifications.show({ color: 'red', message: errorOf(e).message }) });
}

export function ChatProject({ chat, agentId, active, compressing = false }: {
  chat: ChatSessionRecord; agentId: string; active: boolean; compressing?: boolean;
}) {
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.listProjects, enabled: active && Boolean(chat.projectId) });
  const current = projects.data?.find((project) => project.projectId === chat.projectId);
  const unlink = useChatProjectAssignment(agentId, chat.chatSessionId);
  return current ? <ProjectBadge project={current} onUnlink={() => unlink.mutate(null)} loading={unlink.isPending}
    disabled={!active || chat.isWorking || chat.hasPendingQuestion || compressing || unlink.isPending} /> : null;
}

export function ChatProjectDialog({ chat, agentId, active, accountKey, compressing = false, onClose }: {
  chat: ChatSessionRecord; agentId: string; active: boolean; compressing?: boolean; accountKey: string; onClose(): void;
}) {
  const localization = useLocalization();
  const [selection, setSelection] = useState<string | null>(chat.projectId ?? null);
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.listProjects, enabled: active });
  const compression = useQuery({ queryKey: ['chat-history-compression', accountKey, agentId, chat.chatSessionId],
    queryFn: () => api.getChatHistoryCompression(agentId, chat.chatSessionId), enabled: active, refetchInterval: active ? 4000 : false, retry: false });
  const operation = compression.data as { status?: string; Status?: string } | null | undefined;
  const status = String(operation?.status ?? operation?.Status ?? '').toLowerCase();
  const locked = !active || chat.isWorking || chat.hasPendingQuestion || compressing || status === 'queued' || status === 'running';
  const assign = useChatProjectAssignment(agentId, chat.chatSessionId, onClose);
  return <Modal opened={active} onClose={() => { if (!assign.isPending) onClose(); }} title={t('Assign chat to project')}
    closeButtonProps={{ 'aria-label': t('Close project assignment'), disabled: assign.isPending }}><Stack>
    <Text size="sm">{t('The complete existing conversation moves with this chat. Earlier information remains in its history.')}</Text>
    {projects.isPending && <LoadingState />}
    {projects.isError && <ErrorState error={projects.error} retry={() => void projects.refetch()} />}
    <Select label={t('Project')} placeholder={t('No project')} clearable searchable value={selection} onChange={setSelection} disabled={locked || assign.isPending}
      data={[...(projects.data ?? [])].sort(projectNameComparator(localization.language)).map((project) => ({ value: project.projectId, label: project.name + (project.archived ? ` (${t('Archived')})` : '') }))} />
    <BackendAction><Button loading={assign.isPending} disabled={locked || compression.isPending || projects.isPending || projects.isError}
      onClick={() => assign.mutate(selection)}>{t('Save assignment')}</Button></BackendAction>
  </Stack></Modal>;
}
