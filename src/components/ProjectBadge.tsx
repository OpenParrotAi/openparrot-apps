import { Badge, Group, Tooltip } from '@mantine/core';
import { IconUnlink } from '@tabler/icons-react';
import { Link } from 'react-router-dom';
import type { Project } from '../lib/projects';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from './BackendAction';
import { IconAction } from './IconAction';

export function ProjectBadge({ project, onUnlink, disabled, loading, automatic = false }: {
  project: Project; onUnlink?: () => void; disabled?: boolean; loading?: boolean; automatic?: boolean;
}) {
  useLocalization();
  const characters = Array.from(project.name);
  const name = characters.length <= 50 ? project.name : characters.slice(0, 47).join('') + '...';
  const tooltip = automatic ? `${project.name}. ${t('Move this file out of the project folder to unlink it.')}` : project.name;
  return <Group gap={4} wrap="nowrap" className="project-badge-group">
    <Tooltip label={tooltip} withArrow>
      <Badge component={Link} to={`/projects?projectId=${encodeURIComponent(project.projectId)}`} className="project-navigation-badge"
        aria-label={t('Open project {arg0}', { arg0: project.name })} title={tooltip} variant="light" size="lg" tt="none">{name}</Badge>
    </Tooltip>
    {onUnlink && <BackendAction><IconAction label={t('Unlink from project {arg0}', { arg0: project.name })} size="sm" variant="subtle"
      disabled={disabled} loading={loading} onClick={onUnlink}><IconUnlink size={16} /></IconAction></BackendAction>}
  </Group>;
}
