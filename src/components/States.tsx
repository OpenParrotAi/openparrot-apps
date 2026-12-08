import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { useBackendConnection } from '../lib/useBackendConnection';
import { Alert, Button, Center, Loader, Paper, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { IconAlertTriangle, IconInbox } from '@tabler/icons-react';
import { errorOf } from '../types';

export function LoadingState({ label = t("Loading…") }: { label?: string }) {
  useLocalization(); const { state } = useBackendConnection(); if (state === 'unreachable') return <Alert color="orange">{t("This content has not been loaded. It will load when the backend connection returns.")}</Alert>; return <Center h={260}><Stack align="center"><Loader color="accent"/><Text c="dimmed">{label}</Text></Stack></Center>; }
export function EmptyState({ title, message, action }: { title: string; message: string; action?: React.ReactNode }) {
  useLocalization(); const { state } = useBackendConnection(); if (state === 'unreachable') return <Alert color="orange">{t("No content is available in this view yet. Reconnect to load it.")}</Alert>; return <Paper className="glass-panel empty-or-error" p="xl"><Stack align="center" maw={440}><ThemeIcon size={54} radius="xl" variant="light"><IconInbox/></ThemeIcon><Title order={3}>{title}</Title><Text c="dimmed">{message}</Text>{action}</Stack></Paper>; }
export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  useLocalization(); return <Alert color="red" icon={<IconAlertTriangle/>} title={t("Couldn’t load this view")}>{errorOf(error).message}{retry && <Button color="red" variant="light" size="xs" ml="md" onClick={retry}>{t("Try again")}</Button>}</Alert>; }
