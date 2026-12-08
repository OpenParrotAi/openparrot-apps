import { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Chip, Group, Modal, Pagination, SimpleGrid, Stack, TagsInput, Text, TextInput } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/ipc';
import type { VaultPicture } from '../lib/pictures';
import { pictureErrorMessage, refreshVaultPictures } from '../lib/vaultPictureQueries';
import { useBackendConnection } from '../lib/useBackendConnection';
import { errorOf } from '../types';
import { t } from '../localization/translate';
import { useLocalization } from '../localization/store';
import { useConfirmation } from './ConfirmationProvider';
import { VaultPictureDetails, VaultPictureImage, type PictureEditState } from './VaultPictureDetails';

export function VaultPictureDialog({ workspaceId, onClose, onInsert, readOnly = false, allowUpload = true }: {
  workspaceId: string; onClose(): void; onInsert?(picture: VaultPicture, alt: string): void; readOnly?: boolean; allowUpload?: boolean;
}) {
  useLocalization();
  const client = useQueryClient();
  const confirm = useConfirmation();
  const { writesBlocked } = useBackendConnection();
  const [query, setQuery] = useState('');
  const [debounced] = useDebouncedValue(query, 250);
  const [filters, setFilters] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [alt, setAlt] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<{ fileName: string; edit: boolean } | null>(null);
  const [editState, setEditState] = useState<PictureEditState>({ dirty: false, busy: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const live = useRef(true);
  const running = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const list = useQuery({ queryKey: ['vault-pictures', workspaceId, debounced, filters, page], queryFn: () => api.listPictures({ workspaceId, query: debounced, tags: filters, offset: (page - 1) * 24 }), retry: false });
  const suggestions = useQuery({ queryKey: ['vault-picture-tags', workspaceId], queryFn: () => api.pictureTags(workspaceId), retry: false });
  const unavailable = [404, 405, 501].includes(errorOf(list.error).status ?? 0);
  const cannotWrite = busy || readOnly || writesBlocked || unavailable || list.isError || list.isPending;
  const totalPages = Math.max(1, Math.ceil((list.data?.total ?? 0) / 24));
  useEffect(() => { if (list.data && page > totalPages) setPage(totalPages); }, [list.data, page, totalPages]);
  const action = async (run: () => Promise<void>) => {
    if (running.current || cannotWrite) return;
    running.current = true; setBusy(true); setError('');
    try { await run(); } catch (reason) { if (live.current) setError(pictureErrorMessage(reason)); }
    finally { running.current = false; if (live.current) setBusy(false); }
  };
  const leaveDetails = async (close: boolean) => {
    if (busy || editState.busy) return;
    if (editState.dirty && !await confirm({ title: t('Discard unsaved changes?'), message: t('Your picture hashtag changes have not been saved.'), confirmLabel: t('Discard'), dangerous: false })) return;
    if (close) onClose(); else setSelected(null);
  };
  return <Modal opened onClose={() => void leaveDetails(true)} title={onInsert ? t('Insert picture…') : t('Pictures')} size="xl" closeButtonProps={{ disabled: busy || editState.busy, 'aria-label': t('Close pictures') }} closeOnClickOutside={!busy && !editState.busy} closeOnEscape={!busy && !editState.busy}>
    {selected ? <Stack>
      <Button variant="subtle" disabled={editState.busy} onClick={() => void leaveDetails(false)}>{t('Back to pictures')}</Button>
      <VaultPictureDetails key={selected.fileName} workspaceId={workspaceId} fileName={selected.fileName} readOnly={readOnly} editInitially={selected.edit} onEditStateChange={setEditState} />
    </Stack> : <Stack>
      <Text size="sm">{t('Pictures are stored at up to 2048 pixels per edge. Animated pictures use the first frame.')}</Text>
      {(error || list.error) && <Alert color="red">{error || pictureErrorMessage(list.error, true)}{list.error && <Button variant="subtle" onClick={() => void list.refetch()}>{t('Try again')}</Button>}</Alert>}
      {onInsert && <TextInput label={t('Alt text')} value={alt} onChange={e => setAlt(e.currentTarget.value)} maxLength={1000} />}
      {allowUpload && <>
        <TagsInput label={t('Picture hashtags')} description={t('Optional. Tags apply wherever this picture is used.')} value={tags} onChange={setTags} data={suggestions.data ?? []} maxTags={20} disabled={cannotWrite} />
        <Button disabled={cannotWrite} loading={busy} onClick={() => void action(async () => {
          const picture = await api.uploadPicture(workspaceId, tags);
          if (!picture) return;
          await refreshVaultPictures(client, workspaceId);
          if (!live.current) return;
          if (onInsert) onInsert(picture, alt);
          else { setTags([]); setSelected({ fileName: picture.fileName, edit: false }); }
        })}>{t('Upload from computer')}</Button>
      </>}
      {writesBlocked && <Text role="status">{t('Waiting for the backend connection. Your changes have not been submitted.')}</Text>}
      <Text fw={600}>{onInsert ? t('Choose from Vault') : t('Pictures')}</Text>
      <TextInput label={t('Search picture filenames')} maxLength={200} value={query} onChange={e => { setQuery(e.currentTarget.value); setPage(1); }} />
      <fieldset><legend>{t('Hashtag filter')}</legend><Text size="xs">{t('Pictures must match all selected hashtags.')}</Text>
        <Chip.Group multiple value={filters} onChange={value => { setFilters(value); setPage(1); }}><Group gap="xs" mt="xs">{(suggestions.data ?? []).map(tag => <Chip key={tag} value={tag}>#{tag}</Chip>)}</Group></Chip.Group>
      </fieldset>
      <Button variant="subtle" onClick={() => { setQuery(''); setFilters([]); setPage(1); }}>{t('Reset picture filters')}</Button>
      {list.isPending && <Text role="status">{t('Loading…')}</Text>}
      <SimpleGrid cols={{ base: 1, sm: 3 }}>{(list.data?.items ?? []).map(picture => <Stack key={picture.fileName} gap="xs" style={{ minWidth: 0 }}>
        <VaultPictureImage workspaceId={workspaceId} fileName={picture.fileName} thumbnail onOpen={busy ? undefined : () => setSelected({ fileName: picture.fileName, edit: false })} />
        <Button size="xs" variant="subtle" disabled={busy} onClick={() => setSelected({ fileName: picture.fileName, edit: false })}>{picture.fileName}</Button>
        <Group gap={3}>{picture.tags.map(tag => <Badge key={tag}>#{tag}</Badge>)}</Group>
        {onInsert && <Button size="xs" disabled={busy} onClick={() => onInsert(picture, alt)}>{t('Insert picture')}</Button>}
        <Group gap="xs"><Button size="xs" variant="subtle" disabled={cannotWrite} onClick={() => setSelected({ fileName: picture.fileName, edit: true })}>{t('Edit hashtags')}</Button>
          <Button size="xs" color="red" variant="subtle" disabled={cannotWrite} onClick={() => void action(async () => {
            if (!await confirm({ title: t('Delete picture'), message: t('Deleting this picture can break image references in your notes.'), dangerous: true })) return;
            await api.deletePicture(workspaceId, picture.fileName);
            await Promise.all([
              client.resetQueries({ queryKey: ['vault-picture', workspaceId, picture.fileName] }),
              refreshVaultPictures(client, workspaceId),
            ]);
          })}>{t('Delete')}</Button></Group>
      </Stack>)}</SimpleGrid>
      {!list.isPending && !list.isError && !list.data?.items.length && <Text>{t('No matching pictures.')}</Text>}
      <Pagination total={totalPages} value={page} onChange={setPage} />
    </Stack>}
  </Modal>;
}
