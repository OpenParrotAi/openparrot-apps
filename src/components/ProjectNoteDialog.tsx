import { useState } from 'react';
import { Button, Modal, Stack, Textarea, TextInput } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/ipc';
import { errorOf } from '../types';
import { notifications } from '../lib/notifications';
import { BackendAction } from './BackendAction';
import { backendWritesBlocked } from '../lib/backendConnection';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';

export function ProjectNoteDialog({ projectId, content, chatSessionId, messageId, onClose }: { projectId: string; content: string; chatSessionId?: string; messageId?: string; onClose(): void }) {
  useLocalization();
  const [title, setTitle] = useState(() => t('Project knowledge'));
  const [text, setText] = useState(content);
  const [operationId] = useState(() => crypto.randomUUID());
  const client = useQueryClient();
  const save = useMutation({ mutationFn: () => api.saveProjectNote(projectId, { operationId, title, content: text, chatSessionId, messageId }),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ['project-sources', projectId] }); onClose(); notifications.show({ message: t('Knowledge saved in the project vault folder.') }); },
    onError: (e) => notifications.show({ color: 'red', message: errorOf(e).message }),
  });
  return <Modal opened onClose={onClose} title={t('Remember in project')} size="lg" closeButtonProps={{ 'aria-label': t('Close') }}><form onSubmit={(e) => { e.preventDefault(); if (!backendWritesBlocked()) save.mutate(); }}><Stack>
    <TextInput label={t('Note title')} value={title} onChange={(e) => setTitle(e.currentTarget.value)} required maxLength={120} />
    <Textarea label={t('Knowledge to save')} value={text} onChange={(e) => setText(e.currentTarget.value)} autosize minRows={8} maxRows={20} maxLength={100000} required />
    <BackendAction><Button type="submit" disabled={!title.trim() || !text.trim()} loading={save.isPending}>{t('Save knowledge')}</Button></BackendAction>
  </Stack></form></Modal>;
}
