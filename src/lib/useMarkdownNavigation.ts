import { useCallback } from 'react';
import { notifications } from './notifications';
import { useNavigate } from 'react-router-dom';
import { errorOf } from '../types';
import { personalVaultLocation, type WorkflowResultPath } from './vaultLinks';

export function useMarkdownNavigation() {
  const navigate = useNavigate();
  const onVaultLink = useCallback((vaultPath: string) => {
    navigate(personalVaultLocation(vaultPath));
  }, [navigate]);
  const onWorkflowResultLink = useCallback((reference: WorkflowResultPath) => {
    navigate({ pathname: '/workflows/results', search: new URLSearchParams({ workflowPlan: reference.planId, workflowPath: reference.path }).toString() });
  }, [navigate]);
  const onExternalLink = useCallback((url: string) => {
    if ('__TAURI_INTERNALS__' in window) {
      void import('@tauri-apps/plugin-opener')
        .then(({ openUrl }) => openUrl(url))
        .catch((error) => notifications.show({ color: 'red', message: errorOf(error).message }));
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  }, []);
  return { onVaultLink, onWorkflowResultLink, onExternalLink };
}
