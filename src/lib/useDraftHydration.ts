import { useEffect, useRef } from 'react';

/** A server refresh must not replace an open editor. Changing its identity loads a new draft. */
export function useDraftHydration(key: string, ready: boolean, hydrate: () => void, draftValues: unknown[] = []) {
  const fingerprint = JSON.stringify(draftValues);
  const editor = useRef({ key, initial: fingerprint, hydrated: false, edited: false });
  useEffect(() => {
    if (editor.current.key !== key) editor.current = { key, initial: fingerprint, hydrated: false, edited: false };
    if (editor.current.hydrated) return;
    if (editor.current.initial !== fingerprint) editor.current.edited = true;
    if (ready && !editor.current.edited) {
      editor.current.hydrated = true;
      hydrate();
    }
  }, [key, ready, hydrate, fingerprint]);
}
