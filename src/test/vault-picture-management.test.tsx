import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorView } from '@codemirror/view';
import { MemoryRouter } from 'react-router-dom';
import { VaultPictureDialog } from '../components/VaultPictureDialog';
import { VaultPictureDetails } from '../components/VaultPictureDetails';
import { WorkspacesPage } from '../pages/WorkspacesPage';
import { findVaultPicture } from '../lib/vaultPictureQueries';
import { backendConnection } from '../lib/backendConnection';
import { installApi, tauriApi } from '../lib/ipc';
import { createMockApi } from '../lib/mockApi';
import type { VaultPicture } from '../lib/pictures';

const picture: VaultPicture = { fileName: 'test.png', path: '/_pictures/test.png', contentType: 'image/png', width: 1000, height: 500, size: 123, tags: ['anlage', 'projekt'], version: 'v1' };
const content = { mediaType: 'image/png', base64Data: 'AA==', sizeBytes: 1 };
const pageOf = (items: VaultPicture[]) => ({ items, total: items.length, offset: 0, limit: 24 });
function setup(overrides: Parameters<typeof createMockApi>[0] = {}) {
  installApi(createMockApi({
    listPictures: async () => pageOf([picture]), pictureTags: async () => ['anlage', 'projekt'], fetchPicture: async () => content,
    listWorkspaces: async () => [{ workspaceId: 'vault', isRuntimePersonalVault: true, name: 'Personal Vault' }],
    listWorkspaceEntries: async (_id, path) => path === '_pictures' ? [{ path: '_pictures/test.png', name: 'test.png', kind: 'file' }] : [{ path: '_pictures', name: '_pictures', kind: 'folder' }],
    previewWorkspaceEntry: async () => ({ contentType: 'image/png', size: 123 }), ...overrides,
  }));
}
function mount(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<MemoryRouter><MantineProvider><QueryClientProvider client={client}>{children}</QueryClientProvider></MantineProvider></MemoryRouter>);
  return client;
}
function addTag(tag: string) {
  const input = screen.getByLabelText('Picture hashtags', { selector: 'input' });
  act(() => input.focus());
  fireEvent.change(input, { target: { value: tag } });
  fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
}
afterEach(() => { cleanup(); installApi(tauriApi); backendConnection.select(''); vi.restoreAllMocks(); });

describe('Personal Vault picture management', () => {
  it('finds the exact filename beyond the first search page', async () => {
    const listPictures = vi.fn(async ({ offset }: { offset: number }) => offset === 0
      ? { items: [{ ...picture, fileName: 'test.png-other.png' }], total: 2, offset: 0, limit: 1 }
      : { items: [picture], total: 2, offset: 1, limit: 1 });
    setup({ listPictures });
    expect(await findVaultPicture('vault', 'test.png')).toEqual(picture);
    expect(listPictures).toHaveBeenLastCalledWith({ workspaceId: 'vault', query: 'test.png', tags: [], offset: 1 });
    await expect(findVaultPicture('vault', 'missing.png')).rejects.toMatchObject({ code: 'picture_missing' });
  });

  it.each([false, true])('opens pictures from the file list and returns to files (mobile: %s)', async mobile => {
    setup();
    mount(<WorkspacesPage mobileSurface={mobile} />);
    fireEvent.click(await screen.findByRole('button', { name: '_pictures' }));
    fireEvent.click(await screen.findByRole('button', { name: 'test.png' }));
    expect(await screen.findByRole('img', { name: 'test.png' })).toHaveAttribute('src', expect.stringContaining('data:image/png'));
    expect(await screen.findByText('1000 × 500 px · 123 bytes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit hashtags' })).toBeEnabled();
    expect(screen.queryByText('This file type has no in-app preview. You can still manage it from the workspace list.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: mobile ? 'Back to files' : 'All files' }));
    await waitFor(() => expect(screen.queryByRole('img', { name: 'test.png' })).not.toBeInTheDocument());
  });

  it('opens a gallery without a note and opens a thumbnail in the large view', async () => {
    setup(); mount(<WorkspacesPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pictures' }));
    expect(await screen.findByRole('dialog', { name: 'Pictures' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Insert picture' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Alt text' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'View picture test.png' }));
    expect(await screen.findByText('1000 × 500 px · 123 bytes')).toBeInTheDocument();
  });

  it('updates tags using the loaded version and refreshes the gallery', async () => {
    let current = picture;
    const updatePictureTags = vi.fn(async (_id: string, _name: string, tags: string[]) => { current = { ...picture, tags, version: 'v2' }; return current; });
    setup({ listPictures: async () => pageOf([current]), pictureTags: async () => current.tags, updatePictureTags });
    mount(<VaultPictureDialog workspaceId="vault" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit hashtags' }));
    const input = await screen.findByLabelText('Picture hashtags', { selector: 'input' });
    fireEvent.keyDown(input, { key: 'Backspace', code: 'Backspace' });
    addTag('neu');
    fireEvent.click(screen.getByRole('button', { name: 'Save picture hashtags' }));
    await waitFor(() => expect(updatePictureTags).toHaveBeenCalledWith('vault', 'test.png', ['anlage', 'neu'], 'v1'));
    await waitFor(() => expect(screen.queryByLabelText('Picture hashtags', { selector: 'input' })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Back to pictures' }));
    expect((await screen.findAllByText('#neu')).length).toBeGreaterThan(0);
    expect(screen.queryByText('#projekt')).not.toBeInTheDocument();
  });

  it('keeps upload tags separate and asks before discarding an edited draft', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const onClose = vi.fn();
    setup(); mount(<VaultPictureDialog workspaceId="vault" onClose={onClose} />);
    await screen.findByRole('button', { name: 'Edit hashtags' });
    addTag('upload');
    fireEvent.click(screen.getByRole('button', { name: 'Edit hashtags' }));
    await screen.findByRole('button', { name: 'Save picture hashtags' });
    addTag('draft');
    fireEvent.click(screen.getByRole('button', { name: 'Close pictures' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Save picture hashtags' })).toBeInTheDocument();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Back to pictures' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save picture hashtags' })).not.toBeInTheDocument());
    expect(screen.getByText('upload')).toBeInTheDocument();
    expect(screen.queryByText('draft')).not.toBeInTheDocument();
  });

  it('retains a conflicting draft until an explicit reload and saves with the new version', async () => {
    let current = picture;
    const updatePictureTags = vi.fn().mockImplementationOnce(async () => {
      current = { ...picture, tags: ['server'], version: 'v2' };
      throw { code: 'conflict', status: 409 };
    }).mockImplementation(async (_id, _name, tags) => { current = { ...current, tags, version: 'v3' }; return current; });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    setup({ listPictures: async () => pageOf([current]), pictureTags: async () => current.tags, updatePictureTags });
    mount(<VaultPictureDetails workspaceId="vault" fileName="test.png" editInitially />);
    await screen.findByLabelText('Picture hashtags', { selector: 'input' }); addTag('draft');
    fireEvent.click(screen.getByRole('button', { name: 'Save picture hashtags' }));
    expect(await screen.findByText('These picture hashtags changed. Your draft was kept. Reload the current hashtags before saving again.')).toBeInTheDocument();
    expect(screen.getByText('draft')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save picture hashtags' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(screen.queryByText('draft')).not.toBeInTheDocument());
    expect(updatePictureTags).toHaveBeenCalledTimes(1);
    addTag('merged'); fireEvent.click(screen.getByRole('button', { name: 'Save picture hashtags' }));
    await waitFor(() => expect(updatePictureTags).toHaveBeenLastCalledWith('vault', 'test.png', ['server', 'merged'], 'v2'));
  });

  it('disables mutations in a read-only gallery but permits viewing', async () => {
    setup(); mount(<VaultPictureDialog workspaceId="vault" readOnly onClose={() => {}} />);
    expect(await screen.findByRole('button', { name: 'Edit hashtags' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Upload from computer' })).toBeDisabled();
    fireEvent.click(await screen.findByRole('button', { name: 'View picture test.png' }));
    expect(await screen.findByRole('button', { name: 'Edit hashtags' })).toBeDisabled();
  });

  it('keeps a tag draft while writes are blocked and allows saving after reconnection', async () => {
    setup(); mount(<VaultPictureDetails workspaceId="vault" fileName="test.png" editInitially />);
    await screen.findByLabelText('Picture hashtags', { selector: 'input' }); addTag('draft');
    act(() => backendConnection.probe({ state: 'unreachable' }, backendConnection.begin()));
    expect(screen.getByRole('button', { name: 'Save picture hashtags' })).toBeDisabled();
    expect(screen.getByText('draft')).toBeInTheDocument();
    act(() => backendConnection.probe({ state: 'reachable' }, backendConnection.begin()));
    expect(screen.getByRole('button', { name: 'Save picture hashtags' })).toBeEnabled();
  });

  it.each([403, 404])('shows a useful error for unavailable image content (%s)', async status => {
    setup({ fetchPicture: async () => { throw { status }; } });
    mount(<VaultPictureDetails workspaceId="vault" fileName="test.png" />);
    expect(await screen.findByText(status === 403 ? 'You do not have access to this picture.' : 'This picture is no longer available.')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('uploads without inserting and refreshes workspace entries', async () => {
    const uploadPicture = vi.fn(async () => picture);
    setup({ uploadPicture });
    const client = mount(<VaultPictureDialog workspaceId="vault" onClose={() => {}} />);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upload from computer' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Upload from computer' }));
    expect(await screen.findByText('1000 × 500 px · 123 bytes')).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['workspaceEntries', 'vault'] });
    expect(uploadPicture).toHaveBeenCalledWith('vault', []);
  });

  it('only deletes after confirmation and removes the card', async () => {
    let items = [picture];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const deletePicture = vi.fn(async () => { items = []; return {}; });
    setup({ listPictures: async () => pageOf(items), deletePicture });
    mount(<VaultPictureDialog workspaceId="vault" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(deletePicture).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled());
    confirm.mockReturnValue(true); fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('No matching pictures.')).toBeInTheDocument();
    expect(deletePicture).toHaveBeenCalledWith('vault', 'test.png');
  });

  it('offers gallery viewing and tags on mobile without desktop uploads', async () => {
    setup(); mount(<WorkspacesPage mobileSurface />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pictures' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pictures' });
    expect(within(dialog).queryByRole('button', { name: 'Upload from computer' })).not.toBeInTheDocument();
    expect(await within(dialog).findByRole('button', { name: 'Edit hashtags' })).toBeEnabled();
  });
  it('preserves an unsaved Markdown note while opening and closing the gallery', async () => {
    const mutateWorkspaceEntry = vi.fn();
    setup({
      listWorkspaceEntries: async () => [{ path: 'note.md', name: 'note.md', kind: 'file' }],
      previewWorkspaceEntry: async () => ({ text: '# Original', version: 'v1', truncated: false }), mutateWorkspaceEntry,
    });
    mount(<WorkspacesPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'note.md' }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Markdown' }));
    const editor = EditorView.findFromDOM(await screen.findByRole('textbox', { name: 'Workspace Markdown editor' }))!;
    act(() => editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: '# Unsaved' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Pictures' }));
    await screen.findByRole('dialog', { name: 'Pictures' });
    fireEvent.click(screen.getByRole('button', { name: 'Close pictures' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pictures' })).not.toBeInTheDocument());
    expect(editor.state.doc.toString()).toBe('# Unsaved');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(mutateWorkspaceEntry).not.toHaveBeenCalled();
  });

  it.each([false, true])('guards unsaved tags when leaving the file preview (mobile: %s)', async mobile => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    setup(); mount(<WorkspacesPage mobileSurface={mobile} />);
    fireEvent.click(await screen.findByRole('button', { name: '_pictures' }));
    fireEvent.click(await screen.findByRole('button', { name: 'test.png' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit hashtags' }));
    addTag('draft');
    fireEvent.click(screen.getByRole('button', { name: mobile ? 'Back to files' : 'All files' }));
    expect(confirm).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save picture hashtags' })).toBeInTheDocument();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: mobile ? 'Back to files' : 'All files' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save picture hashtags' })).not.toBeInTheDocument());
  });

  it('keeps the detail view open while a save is pending and does not submit twice', async () => {
    let finish!: (value: VaultPicture) => void;
    const updatePictureTags = vi.fn(() => new Promise<VaultPicture>(resolve => { finish = resolve; }));
    const onClose = vi.fn();
    setup({ updatePictureTags }); mount(<VaultPictureDialog workspaceId="vault" onClose={onClose} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit hashtags' }));
    await screen.findByRole('button', { name: 'Save picture hashtags' }); addTag('draft');
    fireEvent.click(screen.getByRole('button', { name: 'Save picture hashtags' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save picture hashtags' }));
    expect(screen.getByRole('button', { name: 'Close pictures' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Back to pictures' })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
    expect(updatePictureTags).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ...picture, tags: [...picture.tags, 'draft'], version: 'v2' }));
  });

  it('resets pagination for filename searches and hashtag filters', async () => {
    const listPictures = vi.fn(async ({ offset }: { offset: number }) => ({ items: [picture], total: 25, offset, limit: 24 }));
    setup({ listPictures }); mount(<VaultPictureDialog workspaceId="vault" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: '2' }));
    await waitFor(() => expect(listPictures).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 24 })));
    fireEvent.change(screen.getByRole('textbox', { name: 'Search picture filenames' }), { target: { value: 'test' } });
    await waitFor(() => expect(listPictures).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0, query: 'test' })));
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '#anlage' }));
    await waitFor(() => expect(listPictures).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0, tags: ['anlage'] })));
  });

  it('keeps an unfinished tag draft when a save fails', async () => {
    const updatePictureTags = vi.fn(async () => { throw { code: 'http_error', status: 400 }; });
    const onEditStateChange = vi.fn();
    setup({ updatePictureTags });
    mount(<VaultPictureDetails workspaceId="vault" fileName="test.png" editInitially onEditStateChange={onEditStateChange} />);
    const input = await screen.findByLabelText('Picture hashtags', { selector: 'input' });
    act(() => input.focus());
    fireEvent.change(input, { target: { value: 'unfinished' } });
    expect(onEditStateChange).toHaveBeenLastCalledWith({ dirty: true, busy: false });
    fireEvent.click(screen.getByRole('button', { name: 'Save picture hashtags' }));
    await waitFor(() => expect(updatePictureTags).toHaveBeenCalledWith('vault', 'test.png', ['anlage', 'projekt', 'unfinished'], 'v1'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save picture hashtags' })).toBeEnabled());
    expect(screen.getByLabelText('Picture hashtags', { selector: 'input' })).toHaveValue('unfinished');
  });

  it('clears an open file preview after deleting the same picture in the gallery', async () => {
    let deleted = false;
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    setup({
      listPictures: async () => pageOf(deleted ? [] : [picture]),
      fetchPicture: async () => { if (deleted) throw { status: 404 }; return content; },
      deletePicture: async () => { deleted = true; return {}; },
    });
    mount(<WorkspacesPage />);
    fireEvent.click(await screen.findByRole('button', { name: '_pictures' }));
    fireEvent.click(await screen.findByRole('button', { name: 'test.png' }));
    await screen.findByRole('img', { name: 'test.png' });
    fireEvent.click(screen.getByRole('button', { name: 'Pictures' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await screen.findByText('No matching pictures.');
    fireEvent.click(screen.getByRole('button', { name: 'Close pictures' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pictures' })).not.toBeInTheDocument());
    expect(screen.queryByRole('img', { name: 'test.png' })).not.toBeInTheDocument();
    expect(screen.queryByText('1000 × 500 px · 123 bytes')).not.toBeInTheDocument();
    expect(screen.getAllByText('This picture is no longer available.').length).toBeGreaterThan(0);
  });

});
