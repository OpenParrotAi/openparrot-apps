import { useState } from 'react';
import { Alert, Button, Card, Group, Select, Stack, Text, TextInput } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/ipc';
import type { ProjectEmbeddingConfig } from '../lib/projects';
import { errorOf } from '../types';
import { notifications } from '../lib/notifications';
import { BackendAction } from './BackendAction';
import { ErrorState } from './States';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';

export function ProjectEmbeddingSettings() {
  useLocalization();
  const query = useQuery({ queryKey: ['project-embeddings'], queryFn: api.getProjectEmbeddings });
  return <Card withBorder><Stack><Text fw={600}>{t('Project embeddings')}</Text><Text size="sm" c="dimmed">{t('Use a locally hosted embedding model separately from your chat models. The backend must be able to reach the configured LM Studio or Ollama connection.')}</Text>
    {query.error && <ErrorState error={query.error} />}{query.data && <EmbeddingForm key={query.data.generation ?? 'initial'} initial={query.data} />}
  </Stack></Card>;
}
function EmbeddingForm({ initial }: { initial: ProjectEmbeddingConfig }) {
  useLocalization();
  const [body, setBody] = useState(initial); const client = useQueryClient();
  const report = (e: unknown) => notifications.show({ color: 'red', message: errorOf(e).message });
  const save = useMutation({ mutationFn: () => api.saveProjectEmbeddings(body), onSuccess: async () => { await client.invalidateQueries({ queryKey: ['project-embeddings'] }); notifications.show({ message: t('Embedding configuration saved. Project indexes will be rebuilt.') }); }, onError: report });
  const test = useMutation({ mutationFn: api.testProjectEmbeddings, onSuccess: (result) => notifications.show({ message: t('Local embedding model connected ({dimensions} dimensions).', { dimensions: result.dimensions }) }), onError: report });
  return <Stack><Select label={t('Embedding provider')} value={body.provider || 'none'} data={[{ value: 'none', label: t('Text search only') }, { value: 'LMStudio', label: 'LM Studio' }, { value: 'Ollama', label: 'Ollama' }]} onChange={(value) => setBody({ ...body, provider: value === 'none' ? '' : value as ProjectEmbeddingConfig['provider'] })} />
    {body.provider && <><TextInput label={t('Installed embedding model')} required value={body.model} onChange={(e) => setBody({ ...body, model: e.currentTarget.value })} maxLength={256} /><TextInput label={t('Model version')} description={t('Change this when replacing the model, its weights or quantization.')} required value={body.modelVersion} onChange={(e) => setBody({ ...body, modelVersion: e.currentTarget.value })} maxLength={128} /><TextInput label={t('Document prefix')} value={body.documentPrefix} onChange={(e) => setBody({ ...body, documentPrefix: e.currentTarget.value })} maxLength={500} /><TextInput label={t('Search query prefix')} value={body.queryPrefix} onChange={(e) => setBody({ ...body, queryPrefix: e.currentTarget.value })} maxLength={500} /></>}
    <Alert>{t('Text search remains available when the local model is unavailable. Project text is never sent to a cloud embedding provider.')}</Alert>
    <Group><BackendAction><Button loading={save.isPending} disabled={Boolean(body.provider && (!body.model.trim() || !body.modelVersion.trim()))} onClick={() => save.mutate()}>{t('Save embedding settings')}</Button></BackendAction><Button variant="light" loading={test.isPending} disabled={!initial.provider} onClick={() => test.mutate()}>{t('Test saved connection')}</Button></Group>
  </Stack>;
}
