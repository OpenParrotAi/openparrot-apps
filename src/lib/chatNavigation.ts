import type { ChatNavigationGroup, ChatSessionRecord } from '../types';
import { errorOf } from '../types';
import { projectNameComparator, type Project } from './projects';
import { t } from '../localization/translate';
import type { QueryClient } from '@tanstack/react-query';

export const chatGroupKey = (chat: Pick<ChatSessionRecord, 'projectId'>) => chat.projectId ?? 'unassigned';
export const navigationUnavailable = (error: unknown) => Boolean(error && [404, 405].includes(errorOf(error).status ?? 0));

export function updateNavigationCache(client: QueryClient, scopeKey: readonly string[], saved: ChatNavigationGroup) {
  client.setQueriesData<ChatNavigationGroup[]>({ queryKey: [...scopeKey, 'navigation'] }, (groups) => groups?.map((group) =>
    group.groupKey === saved.groupKey ? { ...group, collapsed: saved.collapsed, manualOrder: saved.manualOrder,
      revision: saved.revision, totalCount: saved.totalCount } : group));
}

export function chatNavigationGroups(groups: readonly ChatNavigationGroup[], projects: readonly Project[], language: string, search: string, includeEmptyDropTargets = false) {
  const projectMap = new Map(projects.map((project) => [project.projectId, project]));
  const compare = projectNameComparator(language);
  const term = search.trim().toLocaleLowerCase(language);
  const visible = groups.filter((group) => group.totalCount > 0);
  if (includeEmptyDropTargets) {
    const occupied = new Set(visible.map((group) => group.groupKey));
    for (const projectId of [...projectMap.keys(), null]) {
      const groupKey = projectId ?? 'unassigned';
      if (!occupied.has(groupKey)) visible.push({ groupKey, projectId, totalCount: 0, matchingCount: 0, collapsed: true, manualOrder: false, revision: 0 });
    }
  }
  return visible.map((group) => {
    const project = group.projectId ? projectMap.get(group.projectId) : undefined;
    const name = group.projectId ? project?.name ?? t('Project unavailable') : t('Without project');
    const projectMatches = Boolean(term && name.toLocaleLowerCase(language).includes(term));
    return { ...group, name, archived: project?.archived ?? false, projectMatches };
  }).filter((group) => !term || group.projectMatches || group.matchingCount > 0)
    .sort((left, right) => {
      if (left.projectId === null) return right.projectId === null ? 0 : 1;
      if (right.projectId === null) return -1;
      return compare({ name: left.name, projectId: left.groupKey }, { name: right.name, projectId: right.groupKey });
    });
}
