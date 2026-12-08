import { Blob, resolveObjectURL } from 'node:buffer';
import { URL } from 'node:url';
import { Worker, type TransferListItem } from 'node:worker_threads';
import { vi } from 'vitest';

// jsdom has no workers. Run the library's actual Blob-worker source in an
// isolated Node worker instead of mocking PNG decompression or PDF output.
class BrowserWorker {
  onmessage?: (event: { data: unknown }) => void;
  onerror?: (event: { error: Error; message: string }) => void;
  private readonly ready: Promise<Worker>;

  constructor(url: string) {
    const blob = resolveObjectURL(url);
    if (!blob) throw new Error('Expected a local Blob worker URL');
    this.ready = blob.text().then((source) => {
      const bootstrap = `
        const { parentPort } = require('node:worker_threads');
        globalThis.self = globalThis;
        globalThis.onmessage = null;
        globalThis.postMessage = (data, transfers) => parentPort.postMessage(data, transfers);
        const listeners = new Map();
        globalThis.addEventListener = (type, listener) => {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type).add(listener);
        };
        globalThis.removeEventListener = (type, listener) => listeners.get(type)?.delete(listener);
        parentPort.on('message', data => {
          try {
            const event = { data };
            globalThis.onmessage?.(event);
            for (const listener of listeners.get('message') ?? []) listener(event);
          } catch (error) {
            const handlers = listeners.get('error');
            if (!handlers?.size) throw error;
            for (const listener of handlers) listener({ error });
          }
        });
      `;
      // fflate creates a classic (non-module) worker, so use classic script
      // semantics for this trusted library-generated source in tests only.
      const worker = new Worker(bootstrap + source, { eval: true });
      worker.on('message', (data: unknown) => this.onmessage?.({ data }));
      worker.on('error', (error) => {
        if (this.onerror) this.onerror({ error, message: error.message });
        else throw error;
      });
      return worker;
    });
  }

  postMessage(data: unknown, transfers: TransferListItem[] = []) {
    void this.ready.then((worker) => worker.postMessage(data, transfers));
  }

  terminate() {
    void this.ready.then((worker) => worker.terminate());
  }
}

export function installBrowserWorkers() {
  vi.stubGlobal('Blob', Blob);
  vi.stubGlobal('URL', URL);
  vi.stubGlobal('Worker', BrowserWorker);
  return () => vi.unstubAllGlobals();
}
