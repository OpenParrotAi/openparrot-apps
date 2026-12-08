import { useSyncExternalStore } from 'react';
import { backendConnection, backendWritesBlocked } from './backendConnection';

export function useBackendConnection() {
  const connection = useSyncExternalStore(backendConnection.subscribe, backendConnection.getSnapshot);
  return { ...connection, writesBlocked: backendWritesBlocked() };
}
