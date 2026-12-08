import { t } from '../localization/translate';
import { Avatar, type AvatarProps } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/ipc';
import { asRecord, idOf, labelOf, type Agent } from '../types';

export function AgentAvatar({ agent, size = 36, ...props }: { agent?: Agent; size?: AvatarProps['size'] } & Omit<AvatarProps, 'src' | 'alt' | 'size'>) {
  const agentId = agent ? idOf(agent, 'agentId', 'id') ?? '' : '';
  const displayName = agent ? labelOf(agent, 'Agent') : 'Agent';
  const avatar = useQuery({
    queryKey: ['agent-avatar', agentId, agent?.avatarUpdatedAt ?? null],
    queryFn: () => api.fetchMedia(`/api/agents/${encodeURIComponent(agentId)}/avatar`, `${agentId}-avatar`),
    enabled: Boolean(agentId),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const media = asRecord(avatar.data);
  const source = typeof media.base64Data === 'string'
    ? `data:${String(media.mediaType ?? 'image/jpeg')};base64,${media.base64Data}`
    : undefined;

  return <Avatar {...props} size={size} src={source} alt={t("{arg0} avatar", { arg0: displayName })}>{displayName.slice(0, 1).toUpperCase()}</Avatar>;
}
