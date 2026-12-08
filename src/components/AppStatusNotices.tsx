import { compatibilityMessage, updateMessage } from '../localization/systemMessages';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { useBackendConnection } from '../lib/useBackendConnection';
import { Alert, Box, Button, Center, Group, Image, Loader, Paper, Stack, Text, Title } from '@mantine/core';
import { IconAlertTriangle, IconDownload, IconRefresh, IconServer } from '@tabler/icons-react';
import { useAuth } from '../auth/AuthContext';
import { openExternalUrl, useAppStatus } from '../lib/appStatus';

const RELEASES_URL = 'https://github.com/OpenParrotAi/openparrot-apps/releases/latest';

function DownloadButtons() {
  useLocalization();
  const { update } = useAppStatus();
  const downloads = update?.downloads ?? [];
  if (!downloads.length) {
    return <Button leftSection={<IconDownload size={16} />} onClick={() => void openExternalUrl(RELEASES_URL)}>{t("Open app downloads")}</Button>;
  }
  return <Group>{downloads.map((download) => <Button key={download.url} leftSection={<IconDownload size={16} />} onClick={() => void openExternalUrl(download.url)}>{download.label}</Button>)}</Group>;
}

export function AppStatusNotices({ inline = false, showUpdate = true }: { inline?: boolean; showUpdate?: boolean }) {
  useLocalization();
  const { state: connectionState } = useBackendConnection();
  const { compatibility, update, checkingCompatibility, checkCompatibility, compatibilityWarningDismissed, dismissCompatibilityWarning, updateDismissed, dismissUpdate } = useAppStatus();
  const compatibilityWarning = connectionState !== 'unreachable' && !compatibilityWarningDismissed && (compatibility.state === 'legacy' || compatibility.state === 'unavailable');
  const updateAvailable = showUpdate && update?.state === 'available' && !updateDismissed && compatibility.state !== 'incompatible';
  if (!compatibilityWarning && !updateAvailable) return null;
  return <Box className={inline ? undefined : 'app-top-notice app-status-notices'} pos={inline ? undefined : 'fixed'} style={inline ? undefined : { zIndex: 400 }}>
    <Stack gap="sm">
      {compatibilityWarning && <Alert withCloseButton closeButtonLabel={t("Dismiss compatibility warning")} onClose={dismissCompatibilityWarning} color="orange" icon={<IconAlertTriangle size={18} />} title={t("Backend compatibility is unverified")}>
        <Stack gap="xs"><Text size="sm">{compatibilityMessage(compatibility)}</Text><Group><Button size="xs" variant="light" loading={checkingCompatibility} leftSection={<IconRefresh size={14} />} onClick={() => void checkCompatibility()}>{t("Check again")}</Button></Group></Stack>
      </Alert>}
      {updateAvailable && <Alert withCloseButton closeButtonLabel={t("Dismiss update notice")} onClose={dismissUpdate} color="blue" icon={<IconDownload size={18} />} title={t("OpenParrotAI {arg0} is available", { arg0: update.latestVersion })}>
        <Stack gap="xs"><Text size="sm">{updateMessage(update)}</Text><DownloadButtons /></Stack>
      </Alert>}
    </Stack>
  </Box>;
}

export function CompatibilityBlocker() {
  useLocalization();
  const { session, signOut } = useAuth();
  const { compatibility, checkingCompatibility, checkCompatibility, clearForServerChange, update } = useAppStatus();
  const changeServer = async () => {
    if (session?.authenticated) await signOut();
    await clearForServerChange();
  };
  return <Center mih="100dvh" p="xl">
    <Paper className="glass-panel" p="xl" maw={640} w="100%">
      <Stack align="flex-start">
        <Image src="/assets/images/openparrot-logo.png" w={64} h={64} fit="contain" />
        <Title order={1}>{t("App update required")}</Title>
        <Text>{compatibilityMessage(compatibility)}</Text>
        <Text size="sm" c="dimmed">{t("Installed app:")} {compatibility.appVersion || t("unknown")}  {t("· Backend:")} {compatibility.backendVersion ?? t("unknown")}  {t("· Required app:")} {compatibility.minimumAppVersion ?? t("a compatible release")}</Text>
        {update?.state === 'error' && <Alert color="orange">{updateMessage(update)}</Alert>}
        {update?.state === 'upToDate' && <Alert color="orange">{t("No compatible app update is available for this backend. Update the backend or contact its administrator.")}</Alert>}
        {update?.state === 'available' && !update.compatibilityConfirmed && <Alert color="orange">{t("The available update could not be confirmed against this backend. Ask the administrator to update the backend if no compatible app is listed.")}</Alert>}
        <DownloadButtons />
        <Group>
          <Button variant="light" loading={checkingCompatibility} leftSection={<IconRefresh size={16} />} onClick={() => void checkCompatibility()}>{t("Check again")}</Button>
          <Button variant="subtle" leftSection={<IconServer size={16} />} onClick={() => void changeServer()}>{t("Use another server")}</Button>
        </Group>
        {checkingCompatibility && <Group gap="xs"><Loader size="xs" /><Text size="sm" c="dimmed">{t("Checking compatibility…")}</Text></Group>}
      </Stack>
    </Paper>
  </Center>;
}
