import { useState } from 'react';
import { Button, Group, Modal, Select, Stack, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/ipc';
import { errorOf } from '../types';
import { notifications } from '../lib/notifications';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from './BackendAction';
import { ProjectBadge } from './ProjectBadge';
import { ErrorState, LoadingState } from './States';
import { useProjectSourceAssignment } from '../lib/useProjectSourceAssignment';
import type { ProjectSourceAssignment } from '../lib/projects';

export function VaultProjects({ path, active }: { path: string; active: boolean }) {
  const client = useQueryClient();
  const membership = useQuery({ queryKey: ['source-projects', path], queryFn: () => api.projectsForSource(path), enabled: active });
  const unlink = useMutation({ mutationFn: (projectId: string) => api.unlinkProjectSource(projectId, path), onSuccess: async () => {
    await Promise.all(['source-projects', 'project-sources', 'project-index', 'projects'].map((key) => client.invalidateQueries({ queryKey: [key] })));
  }, onError: (e) => notifications.show({ color: 'red', message: errorOf(e).message }) });
  const normalizedPath = path.replaceAll('\\', '/').replace(/^\/+/, '');
  return <Group gap="xs" justify="flex-end">{(membership.data ?? []).map((project) => {
    const automatic = normalizedPath.startsWith(project.folderPath + '/');
    return <ProjectBadge key={project.projectId} project={project} automatic={automatic}
      onUnlink={automatic ? undefined : () => unlink.mutate(project.projectId)} disabled={unlink.isPending}
      loading={unlink.isPending && unlink.variables === project.projectId} />;
  })}</Group>;
}

export function VaultProjectDialog({ path, active, onClose, onAssigned }: { path: string; active: boolean; onClose(): void; onAssigned?(result: ProjectSourceAssignment): void }) {
  useLocalization();
  const [selection, setSelection] = useState<string | null>(null);
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.listProjects, enabled: active });
  const link = useProjectSourceAssignment((result) => {
    onAssigned?.(result);
    onClose();
  });
  return <Modal opened={active} onClose={() => { if (!link.isPending) onClose(); }} title={t('Link file to project')}
    closeButtonProps={{ 'aria-label': t('Close project assignment'), disabled: link.isPending }}><Stack>
    <Text size="sm">{t('The file moves into the project folder. Existing project links are kept. If its name is taken, a numbered suffix is added.')}</Text>
    {projects.isPending && <LoadingState />}
    {projects.isError && <ErrorState error={projects.error} retry={() => void projects.refetch()} />}
    <Select label={t('Project')} placeholder={t('Select project')} searchable value={selection} onChange={setSelection} disabled={link.isPending}
      data={(projects.data ?? []).map((project) => ({ value: project.projectId, label: project.name }))} />
    <BackendAction><Button disabled={!selection || !active || projects.isError} loading={link.isPending}
      onClick={() => { if (selection) link.mutate({ projectId: selection, path }); }}>{t('Link to project')}</Button></BackendAction>
  </Stack></Modal>;
}
