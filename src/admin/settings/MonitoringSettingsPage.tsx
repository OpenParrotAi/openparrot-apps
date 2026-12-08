import { numberInputProps } from '../../localization/format';
import { useLocalization } from '../../localization/store';
import { t } from '../../localization/translate';
import { useDraftHydration } from '../../lib/useDraftHydration';
import { BackendAction } from '../../components/BackendAction';
import { useState } from 'react';
import { Alert, Button, Card, Group, NumberInput, SimpleGrid, Stack, Switch, Text, Textarea } from '@mantine/core';
import { notifications } from '../../lib/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/ipc';
import { errorOf, type JsonRecord, type MonitoringSettingsRecord } from '../../types';

const numberValue = (value: string | number) => typeof value === 'number' ? value : Number(value);

export function MonitoringSettingsPage() {
  useLocalization();
  const client = useQueryClient(); const query = useQuery({ queryKey: ['settings', 'monitoring'], queryFn: api.adminGetMonitoringSettings });
  const [draft, setDraft] = useState<MonitoringSettingsRecord | null>(null); const [overrides, setOverrides] = useState('{}'); const [jsonError, setJsonError] = useState('');
  useDraftHydration('monitoring', query.data !== undefined, () => { if (query.data) { setDraft(query.data); setOverrides(JSON.stringify(query.data.serviceOverrides ?? {}, null, 2)); } }, [draft, overrides]);
  const save = useMutation({ mutationFn: (body: JsonRecord) => api.adminSaveMonitoringSettings(body), onSuccess: (value) => { client.setQueryData(['settings', 'monitoring'], value); notifications.show({ color: 'green', get message() { return t("Monitoring settings saved."); } }); }, onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  if (!draft) return <Card className="glass-panel"><Text c="dimmed">{t("Loading monitoring settings…")}</Text></Card>;
  const threshold = (key: keyof MonitoringSettingsRecord['thresholds'], value: string | number | boolean) => setDraft({ ...draft, thresholds: { ...draft.thresholds, [key]: value } });
  const submit = () => {
    try {
      const parsed = JSON.parse(overrides) as JsonRecord; setJsonError('');
      const { retentionHours: _retention, cleanupTimeUtc: _cleanup, updatedAt: _updated, ...body } = draft;
      void _retention; void _cleanup; void _updated;
      save.mutate({ ...body, serviceOverrides: parsed });
    } catch { setJsonError('Per-service overrides must be a valid JSON object.'); }
  };
  return <Stack className="settings-subpage">
    <Stack gap={2}><Text fw={700}>{t("Monitoring")}</Text><Text c="dimmed">{t("Configure whole-stack collection and sustained threshold transitions.")}</Text></Stack>
    <Card className="glass-panel"><Stack>
      <Switch label={t("Enable monitoring")} checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.currentTarget.checked })}/>
      <NumberInput {...numberInputProps()} label={t("Collection interval (seconds)")} description={t("Valid range: 15–300 seconds.")} min={15} max={300} value={draft.collectionIntervalSeconds} onChange={(value) => setDraft({ ...draft, collectionIntervalSeconds: numberValue(value) })}/>
      <SimpleGrid cols={{ base: 1, md: 3 }}>
        <NumberInput {...numberInputProps()} label={t("CPU warning %")} min={0} max={10000} value={draft.thresholds.cpuWarningPercent} onChange={(value) => threshold('cpuWarningPercent', numberValue(value))}/>
        <NumberInput {...numberInputProps()} label={t("Memory warning %")} min={0} max={100} value={draft.thresholds.memoryWarningPercent} onChange={(value) => threshold('memoryWarningPercent', numberValue(value))}/>
        <NumberInput {...numberInputProps()} label={t("Disk warning %")} min={0} max={100} value={draft.thresholds.diskWarningPercent} onChange={(value) => threshold('diskWarningPercent', numberValue(value))}/>
        <NumberInput {...numberInputProps()} label={t("CPU critical %")} min={0} max={10000} value={draft.thresholds.cpuCriticalPercent} onChange={(value) => threshold('cpuCriticalPercent', numberValue(value))}/>
        <NumberInput {...numberInputProps()} label={t("Memory critical %")} min={0} max={100} value={draft.thresholds.memoryCriticalPercent} onChange={(value) => threshold('memoryCriticalPercent', numberValue(value))}/>
        <NumberInput {...numberInputProps()} label={t("Disk critical %")} min={0} max={100} value={draft.thresholds.diskCriticalPercent} onChange={(value) => threshold('diskCriticalPercent', numberValue(value))}/>
      </SimpleGrid>
      <Group grow><NumberInput {...numberInputProps()} label={t("Open after samples")} min={1} max={10} value={draft.breachSampleCount} onChange={(value) => setDraft({ ...draft, breachSampleCount: numberValue(value) })}/><NumberInput {...numberInputProps()} label={t("Recover after samples")} min={1} max={10} value={draft.recoverySampleCount} onChange={(value) => setDraft({ ...draft, recoverySampleCount: numberValue(value) })}/><NumberInput {...numberInputProps()} label={t("Hysteresis points")} min={0} max={20} value={draft.hysteresisPercentagePoints} onChange={(value) => setDraft({ ...draft, hysteresisPercentagePoints: numberValue(value) })}/></Group>
      <Group grow><NumberInput {...numberInputProps()} label={t("Restart count")} min={1} value={draft.restartCount} onChange={(value) => setDraft({ ...draft, restartCount: numberValue(value) })}/><NumberInput {...numberInputProps()} label={t("Restart window (minutes)")} min={1} value={draft.restartWindowMinutes} onChange={(value) => setDraft({ ...draft, restartWindowMinutes: numberValue(value) })}/><NumberInput {...numberInputProps()} label={t("Recurrence cooldown (minutes)")} min={1} value={draft.notificationCooldownMinutes} onChange={(value) => setDraft({ ...draft, notificationCooldownMinutes: numberValue(value) })}/></Group>
      <SimpleGrid cols={{ base: 2, md: 5 }}><Switch label={t("CPU alerts")} checked={draft.thresholds.cpuEnabled} onChange={(event) => threshold('cpuEnabled', event.currentTarget.checked)}/><Switch label={t("Memory alerts")} checked={draft.thresholds.memoryEnabled} onChange={(event) => threshold('memoryEnabled', event.currentTarget.checked)}/><Switch label={t("Disk alerts")} checked={draft.thresholds.diskEnabled} onChange={(event) => threshold('diskEnabled', event.currentTarget.checked)}/><Switch label={t("Health alerts")} checked={draft.thresholds.healthEnabled} onChange={(event) => threshold('healthEnabled', event.currentTarget.checked)}/><Switch label={t("Restart alerts")} checked={draft.thresholds.restartEnabled} onChange={(event) => threshold('restartEnabled', event.currentTarget.checked)}/></SimpleGrid>
      <Textarea label={t("Per-service overrides (JSON)")} description={t("Keys are stable Compose service names. Set enabled or individual thresholds/toggles.")} autosize minRows={7} value={overrides} error={jsonError ? t('Per-service overrides must be a valid JSON object.') : undefined} onChange={(event) => setOverrides(event.currentTarget.value)}/>
      <Alert color="blue" title={t("Fixed data policy")}>{t("Retention is")} {draft.retentionHours}  {t("hours. Cleanup runs at")} {draft.cleanupTimeUtc}  {t("UTC and once at service startup.")}</Alert>
      <BackendAction><Button ml="auto" loading={save.isPending} onClick={submit}>{t("Save monitoring settings")}</Button></BackendAction>
    </Stack></Card>
  </Stack>;
}
