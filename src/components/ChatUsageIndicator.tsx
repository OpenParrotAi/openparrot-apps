import { localizedNumberFormat as localizeLocalizedNumberFormat, formatDateTime as localizeFormatDateTime } from '../localization/format';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { useId, useState } from 'react';
import { Alert, Button, Drawer, Group, Loader, Popover, RingProgress, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { formatStatisticsCost } from '../lib/statistics';
import { useBackendConnection } from '../lib/useBackendConnection';
import { IconAction } from './IconAction';

interface ContextUsage {
  percent: number;
  progress: number;
}

interface Props {
  agentId: string;
  chatSessionId: string;
  accountKey: string;
  usage: ContextUsage | null;
  contextLabel: string | null;
  compressing: boolean;
  isActive: boolean;
  mobile: boolean;
  onCompress: () => void;
}

const tokens = localizeLocalizedNumberFormat();
const dateLabel = (value: string) => localizeFormatDateTime(new Date(value));

export function ChatUsageIndicator({ agentId, chatSessionId, accountKey, usage, contextLabel, compressing, isActive, mobile, onCompress }: Props) {
  useLocalization();
  const [opened, setOpened] = useState(false);
  const panelId = useId();
  const { writesBlocked } = useBackendConnection();
  const query = useQuery({
    queryKey: queryKeys.chatUsage(agentId, chatSessionId, accountKey),
    queryFn: () => api.getChatUsage(agentId, chatSessionId),
    enabled: opened && isActive,
    staleTime: 0,
    refetchInterval: opened && isActive ? 4_000 : false,
    retry: false,
  });
  const data = query.data;
  const color = !usage ? 'gray' : usage.percent >= 100 ? 'orange' : 'parrot';
  const label = contextLabel ? t('{context}. Open chat usage.', { context: contextLabel }) : t('Open chat usage. Context measurement unavailable.');
  const indicator = <IconAction label={label} variant="subtle" size={46} onClick={() => setOpened(!opened)}
    aria-haspopup="dialog" aria-expanded={opened && isActive} aria-controls={opened && isActive ? (mobile ? panelId : `${panelId}-dropdown`) : undefined}
    data-testid="chat-context-usage" data-warning={(usage && usage.percent >= 100) || undefined}>
    {compressing ? <Loader size={24} /> : <RingProgress size={42} thickness={4} roundCaps
      sections={[{ value: usage?.progress ?? 0, color }]}
      label={<Text ta="center" fz={usage && usage.percent >= 100 ? 8 : 9} fw={700} c={color}>{usage ? t("{arg0}%", { arg0: usage.percent }) : '—'}</Text>} />}
  </IconAction>;

  const details = <Stack gap="sm">
    <div><Text fw={650}>{t("Context fill")}</Text><Text size="sm">{contextLabel ?? t("No reliable context measurement yet.")}</Text></div>
    <Text fw={650}>{t("Retained chat usage")}</Text>
    {query.isPending && <Group role="status" gap="xs"><Loader size="sm" /><Text size="sm">{t("Loading chat usage…")}</Text></Group>}
    {query.isError && <Alert color="orange" title={t("Chat usage unavailable")}>
      <Text size="sm">{data ? t("Previously loaded values are shown below and may be out of date.") : t("Usage information could not be loaded. Older backends may not support this feature.")}</Text>
      <Button variant="subtle" size="xs" onClick={() => void query.refetch()}>{t("Retry chat usage")}</Button>
    </Alert>}
    {data && <>
      <Stack gap={4}>
        <Group justify="space-between"><Text size="sm">{t("Input tokens")}</Text><Text size="sm" fw={600}>{tokens.format(data.inputTokens)}</Text></Group>
        <Group justify="space-between"><Text size="sm">{t("Output tokens")}</Text><Text size="sm" fw={600}>{tokens.format(data.outputTokens)}</Text></Group>
        <Group justify="space-between"><Text size="sm">{t("Total tokens")}</Text><Text size="sm" fw={600}>{tokens.format(data.inputTokens + data.outputTokens)}</Text></Group>
        <Group justify="space-between"><Text size="sm">{t("{arg0} ({arg1})", { arg0: t("Estimated cost"), arg1: data.currencyCode ?? 'USD' })}</Text><Text size="sm" fw={600}>{formatStatisticsCost(data.estimatedCost, data)}</Text></Group>
      </Stack>
      {(data.missingInputTokenRecordCount > 0 || data.missingOutputTokenRecordCount > 0) && <Text size="sm" c="orange">{t("Token totals are incomplete: some calls did not report input or output tokens.")}</Text>}
      {data.usageRecordCount === 0 ? <Text size="sm" c="dimmed">{t("No retained usage records for this chat.")}</Text>
        : <Text size="sm" c="dimmed">{t('{count} calls · Recorded period: {from} to {to}', { count: data.usageRecordCount, from: data.firstActivityAt ? dateLabel(data.firstActivityAt) : '—', to: data.lastActivityAt ? dateLabel(data.lastActivityAt) : '—' })}</Text>}
      <Text size="xs" c="dimmed">{t('Usage records are retained for {days} days. Totals include assigned workflow, delegation and compression calls. Older records that can no longer be linked to this chat are excluded. Estimates are not a provider bill.', { days: data.usageRetentionDays })}</Text>
    </>}
    <Button variant="light" disabled={compressing || writesBlocked || !usage} onClick={() => { setOpened(false); onCompress(); }}>
      {compressing ? t("Compressing chat history…") : t("Compress chat history")}
    </Button>
  </Stack>;

  if (mobile) return <>
    {indicator}
    <Drawer opened={opened && isActive} onClose={() => setOpened(false)} title={t("Chat usage")} position="bottom" size="auto" trapFocus
      closeButtonProps={{ 'aria-label': t("Close chat usage") }}>
      <div id={panelId}>{details}</div>
    </Drawer>
  </>;

  return <Popover id={panelId} opened={opened && isActive} onChange={setOpened} position="bottom-end" width={360} withArrow trapFocus returnFocus withinPortal hideDetached={false}>
    <Popover.Target>{indicator}</Popover.Target>
    <Popover.Dropdown aria-labelledby={`${panelId}-title`} style={{ maxWidth: 'calc(100vw - 24px)', maxHeight: 'calc(100dvh - 24px)', overflowY: 'auto' }}>
      <Group justify="space-between" mb="sm"><Text id={`${panelId}-title`} fw={700}>{t("Chat usage")}</Text><Button variant="subtle" size="compact-xs" onClick={() => setOpened(false)}>{t("Close")}</Button></Group>
      {details}
    </Popover.Dropdown>
  </Popover>;
}
