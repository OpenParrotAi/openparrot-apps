import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { imageMarkdown, parseNoteImage, pictureFileName } from '../lib/pictures';
import { markdownVisualCompatibility } from '../lib/markdownVisualCompatibility';
import { MarkdownEditor } from '../components/MarkdownEditor';
import { VaultPictureDialog } from '../components/VaultPictureDialog';
import { installApi, tauriApi } from '../lib/ipc';
import { createMockApi } from '../lib/mockApi';

afterEach(() => { cleanup(); installApi(tauriApi); });
const picture = { fileName: 'test.png', path: '/_pictures/test.png', contentType: 'image/png', width: 1000, height: 500, size: 123, tags: ['anlage', 'projekt'], version: 'v1' };
function Wrapper({ children }: { children: React.ReactNode }) {
  return <MantineProvider><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider></MantineProvider>;
}
describe('Vault pictures', () => {
  it('only accepts inert image HTML and root-relative managed paths', () => {
    expect(pictureFileName('/_pictures/../secret.png')).toBeUndefined();
    expect(pictureFileName('https://external.test/pic.png')).toBeUndefined();
    const html = imageMarkdown({ src: picture.path, alt: 'A "quote" & diagram', width: 640 });
    expect(parseNoteImage(html)).toMatchObject({ src: picture.path, alt: 'A "quote" & diagram', width: 640 });
    expect(markdownVisualCompatibility(html)).toEqual({ supported: true });
    for (const html of ['<img src="/_pictures/test.png" onerror="run()">', '<img src="file:///secret" width="2">', '<img src="/_pictures/test.png" width="99999">']) {
      expect(parseNoteImage(html)).toBeUndefined();
      expect(markdownVisualCompatibility(html).supported).toBe(false);
    }
  });
  it('passes all selected hashtags to server-side filtering and reuses a selected picture', async () => {
    const listPictures = vi.fn(async () => ({ items: [picture], total: 1, offset: 0, limit: 24 }));
    const onInsert = vi.fn();
    installApi(createMockApi({ listPictures, pictureTags: async () => ['anlage', 'projekt'], fetchPicture: async () => { throw new Error('missing'); } }));
    render(<Wrapper><VaultPictureDialog workspaceId="vault" onClose={() => {}} onInsert={onInsert} /></Wrapper>);
    await screen.findByRole('button', { name: 'Insert picture' });
    fireEvent.click(await screen.findByRole('checkbox', { name: '#anlage' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: '#projekt' }));
    await waitFor(() => expect(listPictures).toHaveBeenLastCalledWith(expect.objectContaining({ tags: ['anlage', 'projekt'], offset: 0 })));
    fireEvent.change(screen.getByRole('textbox', { name: 'Alt text' }), { target: { value: 'Diagram' } });
    fireEvent.click(screen.getByRole('button', { name: 'Insert picture' }));
    expect(onInsert).toHaveBeenCalledWith(picture, 'Diagram');
  });
  it.each([404, 405, 501])('disables upload with an explanation when the backend lacks picture endpoints (%s)', async status => {
    installApi(createMockApi({ listPictures: async () => { throw { code: 'http_error', status }; } }));
    render(<Wrapper><VaultPictureDialog workspaceId="vault" onClose={() => {}} onInsert={() => {}} /></Wrapper>);
    await screen.findByText('Picture management requires a newer backend.');
    expect(screen.getByRole('button', { name: 'Upload from computer' })).toBeDisabled();
  });
  it('does not insert failed uploads or late uploads after leaving the note', async () => {
    const onInsert = vi.fn();
    const uploadPicture = vi.fn(async () => { throw { code: 'upload_failed', message: 'Upload failed' }; });
    installApi(createMockApi({ uploadPicture }));
    const first = render(<Wrapper><VaultPictureDialog workspaceId="vault" onClose={() => {}} onInsert={onInsert} /></Wrapper>);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upload from computer' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Upload from computer' }));
    await screen.findByText('Something went wrong. Please try again.');
    expect(onInsert).not.toHaveBeenCalled();
    first.unmount();
    let finish!: (value: typeof picture) => void;
    installApi(createMockApi({ uploadPicture: () => new Promise(resolve => { finish = resolve; }) }));
    const second = render(<Wrapper><VaultPictureDialog workspaceId="vault" onClose={() => {}} onInsert={onInsert} /></Wrapper>);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upload from computer' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Upload from computer' }));
    second.unmount();
    await act(async () => finish(picture));
    expect(onInsert).not.toHaveBeenCalled();
  });
  it('round trips a resized image through the visual editor and supports undo', async () => {
    installApi(createMockApi({ fetchPicture: async () => ({ mediaType: 'image/png', base64Data: 'AA==', sizeBytes: 1 }) }));
    function Editor() {
      const [value, setValue] = useState('<img src="/_pictures/test.png" alt="Diagram" width="640">');
      return <><MarkdownEditor value={value} onChange={setValue} mode="visual" onModeChange={() => {}} enableVisualMode pictureWorkspaceId="vault" editorLabel="Picture editor" /><output data-testid="value">{value}</output></>;
    }
    render(<Wrapper><Editor /></Wrapper>);
    const editor = await screen.findByRole('textbox', { name: 'Picture editor' }, { timeout: 5000 });
    await waitFor(() => expect(editor.querySelector('.vault-picture-node')).not.toBeNull());
    const image = editor.querySelector('.vault-picture-node img')!;
    await waitFor(() => expect(image.getAttribute('src')).toContain('blob:'));
    Object.defineProperty(image, 'naturalWidth', { value: 1000 });
    fireEvent.load(image);
    fireEvent.mouseDown(editor.querySelector('.vault-picture-node')!);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Picture width (px)' }), { target: { value: '320' } });
    await waitFor(() => expect(screen.getByTestId('value').textContent).toContain('width="320"'));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByTestId('value').textContent).toContain('width="640"'));
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    await waitFor(() => expect(screen.getByTestId('value').textContent).toContain('width="320"'));
    expect(screen.getByTestId('value').textContent).not.toContain('blob:');
  });
});
