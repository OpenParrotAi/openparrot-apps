import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from './BackendAction';
import { useState } from 'react';
import { Alert, Button, Group, Modal, Select, Stack, Text, TextInput } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/ipc';
import { errorOf, type PersonalVaultPreferences, type UserWorkspaceProfile } from '../types';
import { MarkdownEditor, type MarkdownEditorMode } from './MarkdownEditor';
import { ErrorState, LoadingState } from './States';

export function VaultPreferencesForm({ profile, save }: {
  profile: UserWorkspaceProfile;
  save(preferences: PersonalVaultPreferences): Promise<unknown>;
}) {
  useLocalization();
  const [instructions, setInstructions] = useState(profile.instructionsMarkdown ?? '');
  const [inbox, setInbox] = useState(profile.defaultInboxFolder ?? '');
  const [templates, setTemplates] = useState(profile.templatesFolder ?? '');
  const [linkStyle, setLinkStyle] = useState(profile.linkStyle ?? 'wikilink');
  const [mode, setMode] = useState<MarkdownEditorMode>('visual');
  const mutation = useMutation({ mutationFn: () => save({ instructionsMarkdown: instructions, defaultInboxFolder: inbox.trim() || null, templatesFolder: templates.trim() || null, linkStyle }) });
  return <Stack>
    <Text size="sm">{t("Guidance for agents working with your personal files. Access rules are managed by your administrator.")}</Text>
    <Text fw={600}>{t("Vault instructions")}</Text>
    <MarkdownEditor enableVisualMode value={instructions} onChange={setInstructions} mode={mode} onModeChange={setMode} height="260px" editorLabel={t("Vault instructions")} />
    <TextInput label={t("Default folder for new files")} value={inbox} onChange={(event) => setInbox(event.currentTarget.value)} />
    <details><summary>{t("Advanced note settings")}</summary><Stack mt="sm">
      <TextInput label={t("Templates folder")} value={templates} onChange={(event) => setTemplates(event.currentTarget.value)} />
      <Select label={t("Link style")} value={linkStyle} allowDeselect={false} data={[{ value: 'wikilink', get label() { return t("Wiki links"); } }, { value: 'markdown', get label() { return t("Markdown links"); } }]} onChange={(value) => value && setLinkStyle(value)} />
    </Stack></details>
    {mutation.isError && <Alert color="red">{errorOf(mutation.error).message}</Alert>}
    {mutation.isSuccess && <Text role="status" size="sm">{t("Preferences saved.")}</Text>}
    <Group justify="flex-end"><BackendAction><Button loading={mutation.isPending} onClick={() => mutation.mutate()}>{t("Save preferences")}</Button></BackendAction></Group>
  </Stack>;
}

export function PersonalVaultSettings({ onClose }: { onClose(): void }) {
  useLocalization();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['personal-vault'], queryFn: api.getPersonalVault });
  return <Modal opened onClose={onClose} title={t("Personal Vault settings")} size="lg">
    {query.isLoading ? <LoadingState /> : query.error && !query.data ? <ErrorState error={query.error} /> : !query.data ? <LoadingState /> : <VaultPreferencesForm profile={query.data} save={async (body) => {
      const profile = await api.savePersonalVaultPreferences(body);
      client.setQueryData(['personal-vault'], profile);
    }} />}
  </Modal>;
}
