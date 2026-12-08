import { t } from '../localization/translate';
import { Avatar, type AvatarProps } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { api } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { asRecord } from '../types';

export function UserAvatar({ size = 36, label, ...props }: {
  size?: AvatarProps['size'];
  label?: string;
} & Omit<AvatarProps, 'src' | 'alt' | 'size'>) {
  const { session } = useAuth();
  const profileQuery = useQuery({
    queryKey: queryKeys.profile,
    queryFn: api.getProfile,
    enabled: Boolean(session?.authenticated),
    staleTime: 60_000,
  });
  const profile = asRecord(profileQuery.data);
  const displayName = label ?? String(profile.displayName ?? profile.name ?? session?.email ?? 'User');
  const avatarQuery = useQuery({
    queryKey: queryKeys.userAvatar(session?.userId ?? session?.email),
    queryFn: () => api.fetchMedia('/api/users/me/avatar', 'user-avatar'),
    enabled: Boolean(session?.authenticated),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const blob = asRecord(avatarQuery.data);
  const source = typeof blob.base64Data === 'string'
    ? `data:${String(blob.mediaType ?? 'image/jpeg')};base64,${blob.base64Data}`
    : undefined;

  return <Avatar {...props} size={size} src={source} alt={t("{arg0} avatar", { arg0: displayName })} aria-label={t("{arg0} avatar", { arg0: displayName })}>{displayName.slice(0, 1).toUpperCase()}</Avatar>;
}
