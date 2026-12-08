import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { Alert, Button, Group, Text } from '@mantine/core';
import { useBackendConnection } from '../lib/useBackendConnection';
import { checkBackendNow } from '../lib/BackendConnectionProvider';

export function BackendConnectionNotice() {
  useLocalization();
  const { state, checking, baseUrl } = useBackendConnection();
  if (!baseUrl || state === 'reachable') return null;
  const title = state === 'unreachable' ? 'Backend unavailable' : state === 'degraded' ? 'Some backend functions are unavailable' : 'Checking backend connection';
  return <Alert className="backend-connection-notice" role="status" aria-live="polite" color="orange" title={t(title)}>
    <Group justify="space-between" gap="xs">
      <Text size="sm">{t("Loaded content may be out of date. Your inputs stay in this app session. Changes are never sent automatically.")}</Text>
      <Button size="xs" variant="light" loading={checking} onClick={() => void checkBackendNow()}>{t("Check again")}</Button>
    </Group>
  </Alert>;
}
