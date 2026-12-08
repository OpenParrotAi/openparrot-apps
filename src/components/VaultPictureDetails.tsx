import { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Group, Image, Stack, TagsInput, Text, UnstyledButton } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/ipc';
import type { VaultPicture } from '../lib/pictures';
import { findVaultPicture, pictureErrorMessage, refreshVaultPictures } from '../lib/vaultPictureQueries';
import { useBackendConnection } from '../lib/useBackendConnection';
import { errorOf } from '../types';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { useConfirmation } from './ConfirmationProvider';

export interface PictureEditState { dirty: boolean; busy: boolean }

export function VaultPictureImage({ workspaceId, fileName, thumbnail = false, onOpen }: { workspaceId: string; fileName: string; thumbnail?: boolean; onOpen?(): void }) {
  useLocalization();
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(!thumbnail);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!ref.current || !window.IntersectionObserver || !thumbnail) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [thumbnail]);
  const image = useQuery({ queryKey: ['vault-picture', workspaceId, fileName], queryFn: () => api.fetchPicture(workspaceId, fileName), enabled: visible || !window.IntersectionObserver, staleTime: 60_000, gcTime: 0, retry: false });
  const supported = image.data && ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(image.data.mediaType);
  const picture = <Image h={thumbnail ? 100 : undefined} mah={thumbnail ? 100 : '65vh'} fit="contain" alt={fileName} src={supported ? `data:${image.data.mediaType};base64,${image.data.base64Data}` : undefined} onError={() => setFailed(true)} />;
  return <div ref={ref} style={{ minHeight: thumbnail ? 100 : 160 }}>
    {image.isError || failed || (image.data && !supported)
      ? <Stack gap="xs"><Text role="status" size="sm">{image.isError ? pictureErrorMessage(image.error) : t('This picture could not be displayed.')}</Text><Button size="xs" variant="subtle" onClick={() => { setFailed(false); void image.refetch(); }}>{t('Try again')}</Button></Stack>
      : image.data && supported
        ? onOpen ? <UnstyledButton onClick={onOpen} aria-label={t('View picture {name}', { name: fileName })} style={{ display: 'block', width: '100%' }}>{picture}</UnstyledButton> : picture
        : <Text size="sm" role="status">{t('Loading picture…')}</Text>}
  </div>;
}

export function VaultPictureDetails({ workspaceId, fileName, readOnly = false, editInitially = false, onEditStateChange }: {
  workspaceId: string; fileName: string; readOnly?: boolean; editInitially?: boolean; onEditStateChange?(state: PictureEditState): void;
}) {
  useLocalization();
  const client = useQueryClient();
  const confirm = useConfirmation();
  const { writesBlocked } = useBackendConnection();
  const [editing, setEditing] = useState<VaultPicture | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState('');
  const live = useRef(true);
  const started = useRef(false);
  const running = useRef(false);
  const details = useQuery({ queryKey: ['vault-picture-details', workspaceId, fileName], queryFn: () => findVaultPicture(workspaceId, fileName), retry: false });
  const suggestions = useQuery({ queryKey: ['vault-picture-tags', workspaceId], queryFn: () => api.pictureTags(workspaceId), retry: false });
  const dirty = Boolean(editing && (tagInput.trim() || JSON.stringify(tags) !== JSON.stringify(editing.tags)));
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { onEditStateChange?.({ dirty, busy }); }, [dirty, busy, onEditStateChange]);
  useEffect(() => () => onEditStateChange?.({ dirty: false, busy: false }), [onEditStateChange]);
  useEffect(() => {
    if (editInitially && details.data && !started.current && !readOnly) {
      started.current = true;
      setEditing(details.data); setTags(details.data.tags);
    }
  }, [editInitially, details.data, readOnly]);
  const cancel = async () => {
    if (busy || (dirty && !await confirm({ title: t('Discard unsaved changes?'), message: t('Your picture hashtag changes have not been saved.'), confirmLabel: t('Discard'), dangerous: false }))) return;
    setEditing(null); setTags([]); setTagInput(''); setConflict(false); setError('');
  };
  const save = async () => {
    if (!editing || running.current || conflict || readOnly || writesBlocked || details.isError) return;
    running.current = true; setBusy(true); setError('');
    try {
      const pendingTag = tagInput.trim();
      const updatedTags = pendingTag && !tags.some(tag => tag.toLowerCase() === pendingTag.toLowerCase()) ? [...tags, pendingTag] : tags;
      const updated = await api.updatePictureTags(workspaceId, fileName, updatedTags, editing.version);
      client.setQueryData(['vault-picture-details', workspaceId, fileName], updated);
      if (live.current) { setEditing(null); setTags([]); setTagInput(''); }
      await refreshVaultPictures(client, workspaceId);
    } catch (reason) {
      if (live.current) {
        if (errorOf(reason).status === 409) setConflict(true);
        else setError(pictureErrorMessage(reason));
      }
    } finally { running.current = false; if (live.current) setBusy(false); }
  };
  const reload = async () => {
    if (running.current) return;
    if (dirty && !await confirm({ title: t('Discard unsaved changes?'), message: t('Reloading replaces your draft with the current picture hashtags.'), confirmLabel: t('Reload'), dangerous: false })) return;
    running.current = true; setBusy(true); setError('');
    try {
      const current = await findVaultPicture(workspaceId, fileName);
      client.setQueryData(['vault-picture-details', workspaceId, fileName], current);
      if (live.current) { setEditing(current); setTags(current.tags); setTagInput(''); setConflict(false); }
    } catch (reason) { if (live.current) setError(pictureErrorMessage(reason, true)); }
    finally { running.current = false; if (live.current) setBusy(false); }
  };
  return <Stack>
    <VaultPictureImage key={`${workspaceId}/${fileName}`} workspaceId={workspaceId} fileName={fileName} />
    <Text fw={600} style={{ overflowWrap: 'anywhere' }}>{fileName}</Text>
    {details.isPending && <Text role="status">{t('Loading…')}</Text>}
    {details.isError && <Alert color="red">{pictureErrorMessage(details.error, true)}<Button variant="subtle" onClick={() => void details.refetch()}>{t('Try again')}</Button></Alert>}
    {details.data && !details.isError && <><Text size="sm">{details.data.width} × {details.data.height} px · {details.data.size} {t('bytes')}</Text>
      <Group gap={4}>{details.data.tags.map(tag => <Badge key={tag}>#{tag}</Badge>)}</Group>
      {!editing && <Button variant="light" disabled={readOnly || writesBlocked || details.isError} onClick={() => { setEditing(details.data); setTags(details.data.tags); }}>{t('Edit hashtags')}</Button>}</>}
    {editing && <>
      <TagsInput label={t('Picture hashtags')} description={t('Optional. Tags apply wherever this picture is used.')} value={tags} onChange={setTags} searchValue={tagInput} onSearchChange={setTagInput} data={suggestions.data ?? []} maxTags={20} disabled={busy || readOnly} />
      {conflict && <Alert color="orange">{t('These picture hashtags changed. Your draft was kept. Reload the current hashtags before saving again.')}<Button variant="light" disabled={busy} onClick={() => void reload()}>{t('Reload')}</Button></Alert>}
      {error && <Alert color="red">{error}</Alert>}
      {writesBlocked && <Text role="status">{t('Waiting for the backend connection. Your changes have not been submitted.')}</Text>}
      <Group><Button loading={busy} disabled={readOnly || writesBlocked || details.isError || conflict || !dirty} onClick={() => void save()}>{t('Save picture hashtags')}</Button><Button variant="subtle" disabled={busy} onClick={() => void cancel()}>{t('Cancel')}</Button></Group>
    </>}
  </Stack>;
}
