import { useEffect, useLayoutEffect, type PropsWithChildren } from 'react';
import { onlineManager, QueryObserver, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { api } from './ipc';
import { backendConnection } from './backendConnection';

let checkNow: (() => Promise<void>) | undefined;
export function checkBackendNow() { return checkNow?.() ?? Promise.resolve(); }

export function retainCachedBackendData(client: QueryClient) {
  const retained = new Map<string, () => void>();
  const retain = () => {
    for (const query of client.getQueryCache().getAll()) {
      if (query.state.data === undefined || retained.has(query.queryHash)) continue;
      retained.set(query.queryHash, () => undefined);
      const observer = new QueryObserver(client, { ...query.options, queryKey: query.queryKey, enabled: false });
      retained.set(query.queryHash, observer.subscribe(() => undefined));
    }
  };
  retain();
  const unsubscribe = client.getQueryCache().subscribe(retain);
  return () => { unsubscribe(); for (const release of retained.values()) release(); retained.clear(); };
}

export function BackendConnectionProvider({ children }: PropsWithChildren) {
  const { session, loading } = useAuth();
  const client = useQueryClient();
  const baseUrl = session?.baseUrl ?? session?.loginHint.baseUrl ?? '';
  const scope = `${baseUrl}|${session?.authenticated ? session.userId ?? session.email : 'signed-out'}`;

  useLayoutEffect(() => {
    if (!loading) backendConnection.select(scope, baseUrl);
  }, [baseUrl, loading, scope]);

  useEffect(() => {
    if (loading) return;
    backendConnection.select(scope, baseUrl);
    let disposed = false;
    let inFlight: Promise<void> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let releaseCache: (() => void) | undefined;
    let previousState = backendConnection.getSnapshot().state;
    const schedule = () => {
      clearTimeout(timer);
      if (!baseUrl || disposed || document.visibilityState === 'hidden') return;
      const unavailable = backendConnection.getSnapshot().state === 'unreachable';
      const delay = unavailable ? [5_000, 10_000, 20_000, 30_000][Math.min(failures, 3)]! : 30_000;
      timer = setTimeout(() => { void check(); }, delay);
    };
    const check = (): Promise<void> => {
      if (inFlight) return inFlight;
      if (!baseUrl || disposed || document.visibilityState === 'hidden') return Promise.resolve();
      if (backendConnection.getSnapshot().scope !== scope) return Promise.resolve();
      clearTimeout(timer);
      const ticket = backendConnection.begin();
      backendConnection.checking(true);
      inFlight = api.checkBackendConnection(baseUrl)
        .then((result) => {
          if (disposed || !backendConnection.current(ticket)) return;
          backendConnection.probe(result, ticket);
          if (result.state === 'reachable') void client.invalidateQueries({ predicate: (query) => query.state.error !== null });
        })
        .catch(() => { if (!disposed) backendConnection.probe({ state: 'degraded' }, ticket); })
        .finally(() => {
          inFlight = undefined;
          if (disposed || !backendConnection.current(ticket)) return;
          backendConnection.checking(false);
          schedule();
          failures = backendConnection.getSnapshot().state === 'unreachable' ? failures + 1 : 0;
        });
      return inFlight;
    };
    const unsubscribe = backendConnection.subscribe(() => {
      const { state } = backendConnection.getSnapshot();
      if (state === 'unreachable' && !releaseCache) releaseCache = retainCachedBackendData(client);
      if (state !== 'unreachable' && releaseCache) { releaseCache(); releaseCache = undefined; }
      onlineManager.setOnline(state !== 'unreachable');
      if (previousState === 'unreachable' && state !== 'unreachable') {
        void client.invalidateQueries();
      }
      if (state === 'unreachable' && previousState !== 'unreachable') {
        failures = 0;
        schedule();
      }
      previousState = state;
    });
    // WebView online/offline flags are hints only. Rust probes the actual backend.
    onlineManager.setEventListener(() => () => undefined);
    onlineManager.setOnline(true);
    const resume = () => { if (document.visibilityState !== 'hidden') void check(); else clearTimeout(timer); };
    window.addEventListener('focus', resume);
    window.addEventListener('online', resume);
    window.addEventListener('offline', resume);
    document.addEventListener('visibilitychange', resume);
    let unlisten: (() => void) | undefined;
    if ('__TAURI_INTERNALS__' in window) {
      void import('@tauri-apps/api/event').then(({ listen }) => listen('tauri://resumed', resume))
        .then((cleanup) => { if (disposed) cleanup(); else unlisten = cleanup; }).catch(() => undefined);
    }
    checkNow = check;
    void check();
    return () => {
      disposed = true;
      clearTimeout(timer);
      unsubscribe();
      releaseCache?.();
      unlisten?.();
      if (checkNow === check) checkNow = undefined;
      window.removeEventListener('focus', resume);
      window.removeEventListener('online', resume);
      window.removeEventListener('offline', resume);
      document.removeEventListener('visibilitychange', resume);
      onlineManager.setOnline(true);
    };
  }, [baseUrl, client, loading, scope]);
  return children;
}
