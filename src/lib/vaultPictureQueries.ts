import type { QueryClient } from '@tanstack/react-query';
import { api } from './ipc';
import type { VaultPicture } from './pictures';
import { t } from '../localization/translate';
import { errorOf } from '../types';

export async function findVaultPicture(workspaceId: string, fileName: string): Promise<VaultPicture> {
  let offset = 0;
  while (true) {
    const page = await api.listPictures({ workspaceId, query: fileName, tags: [], offset });
    const picture = page.items.find(item => item.fileName === fileName);
    if (picture) return picture;
    if (!page.items.length || offset + page.items.length >= page.total) break;
    offset += page.items.length;
  }
  throw { code: 'picture_missing', status: 404, message: t('This picture is no longer available.') };
}

export function pictureErrorMessage(error: unknown, listing = false) {
  const failure = errorOf(error);
  if (listing && [404, 405, 501].includes(failure.status ?? 0) && failure.code !== 'picture_missing') return t('Picture management requires a newer backend.');
  if (failure.status === 404) return t('This picture is no longer available.');
  if (failure.status === 403) return t('You do not have access to this picture.');
  return failure.message;
}

export async function refreshVaultPictures(client: QueryClient, workspaceId: string) {
  await Promise.all(['vault-pictures', 'vault-picture-tags', 'vault-picture-details', 'workspaceEntries'].map(key =>
    client.invalidateQueries({ queryKey: [key, workspaceId] })));
}
