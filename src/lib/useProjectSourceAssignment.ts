import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from './ipc';
import type { ProjectSourceAssignment } from './projects';
import { notifications } from './notifications';
import { errorOf } from '../types';

export function useProjectSourceAssignment(onSuccess: (result: ProjectSourceAssignment) => void) {
  const client = useQueryClient();
  const operation = useRef<{ projectId: string; path: string; operationId: string } | null>(null);
  return useMutation({
    mutationFn: ({ projectId, path }: { projectId: string; path: string }) => {
      if (operation.current?.projectId !== projectId || operation.current.path !== path) {
        operation.current = { projectId, path, operationId: crypto.randomUUID().replaceAll('-', '') };
      }
      return api.assignProjectSource(projectId, { path, operationId: operation.current.operationId });
    },
    onSuccess: async (result) => {
      onSuccess(result);
      operation.current = null;
      await Promise.all(['source-projects', 'project-sources', 'project-index', 'project-folder', 'projects', 'workspaceEntries', 'workspace-folders']
        .map((key) => client.invalidateQueries({ queryKey: [key] })));
    },
    onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }),
  });
}
