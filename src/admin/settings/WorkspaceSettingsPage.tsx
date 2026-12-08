import { numberInputProps } from '../../localization/format';
import { useLocalization } from '../../localization/store';
import { t } from '../../localization/translate';
import { useDraftHydration } from '../../lib/useDraftHydration';
import { BackendAction } from '../../components/BackendAction';
import { Badge, Card, Group, NumberInput, Stack, Switch, Text } from '@mantine/core';
import { notifications } from '../../lib/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { MarkdownEditor, type MarkdownEditorMode } from '../../components/MarkdownEditor';
import { api } from '../../lib/ipc';
import { errorOf } from '../../types';
import { ActionButton, formatUpdated, QueryState, SectionHeading } from './SettingsShared';

export function WorkspaceSettingsPage() {
  useLocalization();
  return <Stack className="settings-subpage"><Stack gap={2}><Text fw={700}>{t("Workspace")}</Text><Text c="dimmed">{t("Shared defaults that apply across the whole workspace.")}</Text></Stack><ChatHistoryCard/><WorkspaceInstructionsCard/></Stack>;
}

function ChatHistoryCard() {
  useLocalization();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['settings', 'chat-history'], queryFn: api.adminGetChatHistorySettings });
  const [enabled, setEnabled] = useState(true); const [threshold, setThreshold] = useState<number | string>(80000);
  useDraftHydration('workspace', query.data !== undefined, () => { if (query.data) { setEnabled(query.data.warningEnabled); setThreshold(query.data.warningInputTokenThreshold); } }, [enabled, threshold]);
  const save = useMutation({ mutationFn: () => api.adminSaveChatHistorySettings({ warningEnabled: enabled, warningInputTokenThreshold: Math.max(1, Math.round(Number(threshold) || 80000)) }), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['settings', 'chat-history'] }); notifications.show({ color: 'teal', get title() { return t("Chat history settings saved"); }, get message() { return t("The warning threshold was updated."); } }); }, onError: (error) => notifications.show({ color: 'red', get title() { return t("Save failed"); }, message: errorOf(error).message }) });
  return <Card className="glass-panel settings-card"><Stack gap="md">
    <SectionHeading title={t("Chat history size warnings")} description={t("Warn users when a chat grows beyond the configured prompt input-token threshold.")} action={<Badge variant="light" color={enabled ? 'teal' : 'gray'}>{enabled ? t("Enabled") : t("Disabled")}</Badge>}/>
    <Text size="sm" c="dimmed">{formatUpdated(query.data?.updatedAt)}</Text><QueryState loading={query.isLoading} error={query.error}/>
    <Switch label={t("Enable warnings")} checked={enabled} onChange={(event) => setEnabled(event.currentTarget.checked)}/>
    <NumberInput {...numberInputProps()} label={t("Input-token threshold")} description={t("Users see a chat warning and receive one notification after this prompt size is observed.")} value={threshold} min={1} step={1000}  onChange={setThreshold}/>
    <Group justify="flex-end"><BackendAction><ActionButton action="save" loading={save.isPending} onClick={() => save.mutate()}>{t("Save chat history settings")}</ActionButton></BackendAction></Group>
  </Stack></Card>;
}

function WorkspaceInstructionsCard() {
  useLocalization();
  const queryClient = useQueryClient(); const [draft, setDraft] = useState(''); const [mode, setMode] = useState<MarkdownEditorMode>('visual');
  const query = useQuery({ queryKey: ['settings', 'workspace'], queryFn: api.adminGetWorkspaceSettings });
  useDraftHydration('workspace', query.data !== undefined, () => { if (query.data) setDraft(query.data.globalInstructions ?? ''); }, [draft]);
  const save = useMutation({ mutationFn: () => api.adminSaveWorkspaceSettings({ globalInstructions: draft }), onSuccess: async (record) => { setDraft(record.globalInstructions); await queryClient.invalidateQueries({ queryKey: ['settings', 'workspace'] }); notifications.show({ color: 'teal', get title() { return t("Global agent settings saved"); }, get message() { return t("The shared instructions applied to every agent were updated."); } }); }, onError: (error) => notifications.show({ color: 'red', get title() { return t("Save failed"); }, message: errorOf(error).message }) });
  return <Card className="glass-panel settings-card"><Stack gap="lg">
    <SectionHeading title={t("Global agent settings")} description={t("Additional instructions applied to every agent before its own system prompt. Changes apply immediately to existing and future agents.")}/>
    <Text size="sm" c="dimmed">{formatUpdated(query.data?.updatedAt)}</Text><QueryState loading={query.isLoading} error={query.error}/>
    <Stack gap="xs"><Text fw={650}>{t("Shared instructions")}</Text><Text size="sm" c="dimmed">{t("Use this for workspace-wide operating rules that every agent should inherit before its personal prompt.")}</Text><MarkdownEditor enableVisualMode value={draft} onChange={setDraft} mode={mode} onModeChange={setMode} height="clamp(320px, 48vh, 560px)" editorLabel={t("Shared instructions")} previewLabel={t("Shared instructions preview")}/></Stack>
    <Group justify="flex-end"><BackendAction><ActionButton action="save" loading={save.isPending} onClick={() => save.mutate()}>{t("Save global settings")}</ActionButton></BackendAction></Group>
  </Stack></Card>;
}
