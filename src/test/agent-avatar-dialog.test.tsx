import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { AgentAvatarDialog } from '../admin/AgentAvatarDialog';
import { createMockApi } from '../lib/mockApi';
import { installApi, tauriApi } from '../lib/ipc';
import { theme } from '../theme';

const nativeDrop = vi.hoisted(() => ({
  handler: undefined as ((event: { payload: { type: string; paths?: string[] } }) => void | Promise<void>) | undefined,
  unlisten: vi.fn(),
}));

vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (handler: typeof nativeDrop.handler) => {
      nativeDrop.handler = handler;
      return nativeDrop.unlisten;
    },
  }),
}));

afterEach(() => {
  cleanup();
  installApi(tauriApi);
  nativeDrop.handler = undefined;
  nativeDrop.unlisten.mockReset();
  delete (window as typeof window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  vi.restoreAllMocks();
});

describe('AgentAvatarDialog', () => {
  it('loads a file received through Tauri native drag and drop', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true });
    const readDroppedAvatarImage = vi.fn(async () => ({
      mediaType: 'image/png',
      base64Data: 'iVBORw0KGgo=',
      fileName: 'parrot.png',
      sizeBytes: 8,
    }));
    installApi(createMockApi({ readDroppedAvatarImage }));
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:parrot');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const view = render(<MantineProvider theme={theme} defaultColorScheme="dark">
      <AgentAvatarDialog opened title="Agent avatar" saving={false} onClose={() => undefined} onSave={() => undefined}/>
    </MantineProvider>);

    expect(screen.getByText('Animated images are saved as a still image of the first frame.')).toBeInTheDocument();
    await waitFor(() => expect(nativeDrop.handler).toBeTypeOf('function'));
    await act(async () => { await nativeDrop.handler?.({ payload: { type: 'enter', paths: ['/tmp/parrot.png'] } }); });
    expect(screen.getByText('Drop image here')).toBeInTheDocument();

    await act(async () => { await nativeDrop.handler?.({ payload: { type: 'drop', paths: ['/tmp/parrot.png'] } }); });
    expect(readDroppedAvatarImage).toHaveBeenCalledWith('/tmp/parrot.png');
    await waitFor(() => expect(createObjectUrl).toHaveBeenCalled());
    const selected = createObjectUrl.mock.calls[0]?.[0];
    expect(selected).toBeInstanceOf(File);
    expect((selected as File).name).toBe('parrot.png');
    expect((selected as File).type).toBe('image/png');

    view.unmount();
    expect(nativeDrop.unlisten).toHaveBeenCalledOnce();
  });
});
