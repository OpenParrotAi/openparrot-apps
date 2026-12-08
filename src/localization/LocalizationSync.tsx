import { backendConnection } from '../lib/backendConnection';
import { useEffect } from 'react';
import { useAuth } from '../auth/AuthContext';
import { refreshLocalization, selectLocalizationAccount } from './account';

export function LocalizationSync() {
  const { session } = useAuth();
  const baseUrl = session?.baseUrl ?? session?.loginHint.baseUrl;
  const userId = session?.authenticated ? session.userId : undefined;
  useEffect(() => {
    selectLocalizationAccount(baseUrl, userId);
    const refresh = () => { void refreshLocalization().catch(() => undefined); };
    refresh();
    let connectionState = backendConnection.getSnapshot().state;
    const unsubscribe = backendConnection.subscribe(() => {
      const next = backendConnection.getSnapshot().state;
      const recovered = next === 'reachable' && connectionState !== 'reachable';
      connectionState = next;
      if (recovered) refresh();
    });
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    return () => { unsubscribe(); selectLocalizationAccount(); window.removeEventListener('online', refresh); window.removeEventListener('focus', refresh); };
  }, [baseUrl, userId]);
  return null;
}
