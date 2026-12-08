import { Alert, Button, Group, Modal, Paper, Stack, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconBook2, IconDeviceDesktop, IconDeviceMobile, IconDownload, IconRefresh } from '@tabler/icons-react';
import { openExternalUrl, useAppStatus } from '../lib/appStatus';
import { useAppEnvironment } from '../lib/environment';
import { useLocalization } from '../localization/store';
import { updateMessage } from '../localization/systemMessages';
import { t } from '../localization/translate';
import type { UpdateStatus } from '../types';
import releaseNotes from '../../RELEASE-NOTES-DEPLOYMENT.md?raw';
import { IconAction } from './IconAction';
import { Markdown } from './Markdown';

export function AppVersionDetails({ mobile = false }: { mobile?: boolean }) {
  const { environment } = useAppEnvironment();
  const { update } = useAppStatus();
  const DeviceIcon = mobile ? IconDeviceMobile : IconDeviceDesktop;
  return (
    <Group gap="sm" wrap="nowrap">
      <DeviceIcon aria-hidden="true" />
      <div>
        <Text fw={650}>{t("OpenParrotAI")} {mobile ? t("mobile") : t("desktop")}</Text>
        <Text size="sm" c="dimmed">
          {t("Tauri 2 ·")} {environment?.os ?? t("unknown")} · {environment?.architecture ?? t("unknown")} {t("· Version")} {environment?.version || update?.currentVersion || t("unknown")}
        </Text>
      </div>
    </Group>
  );
}

export function AppUpdateResult({ update }: { update: UpdateStatus | null }) {
  if (!update) return null;
  if (update.state === 'upToDate') return <Text size="sm" c="dimmed">{t("This is the newest compatible app release available for this platform.")}</Text>;
  if (update.state === 'error') return <Alert color="orange">{updateMessage(update)}</Alert>;
  if (update.state !== 'available') return null;
  return (
    <Alert color="blue" title={t("Version {arg0} is available", { arg0: update.latestVersion })}>
      <Text size="sm">{updateMessage(update)}</Text>
      {update.downloads.length > 0 && <Group mt="xs">
        {update.downloads.map((download) => (
          <Button key={download.url} size="xs" leftSection={<IconDownload size={14} />} onClick={() => void openExternalUrl(download.url)}>
            {download.label}
          </Button>
        ))}
      </Group>}
    </Alert>
  );
}

export function AppReleaseNotes({ inline = false }: { inline?: boolean }) {
  // The inline section supplies its own heading above the bundled version headings.
  const value = inline ? releaseNotes.replace(/^# [^\n]*\n+/, '').replace(/^(#{2,5})(?= )/gm, '#$1') : releaseNotes;
  return <div lang="en"><Markdown value={value} /></div>;
}

export function MobileAppVersion() {
  useLocalization();
  const { update, checkingUpdates, checkForUpdates } = useAppStatus();
  const [notesOpen, notes] = useDisclosure(false);

  return (
    <Paper component="section" aria-label={t("App version")} className="glass-panel profile-version-card" p="lg" mt="lg">
      <Stack gap="sm">
        <Group justify="space-between">
          <AppVersionDetails mobile />
          <Group>
            <IconAction label={t("Release notes")} variant="subtle" onClick={notes.open}><IconBook2 size={17} /></IconAction>
            <IconAction label={t("Check for updates")} variant="light" loading={checkingUpdates} onClick={() => void checkForUpdates()}><IconRefresh size={17} /></IconAction>
          </Group>
        </Group>
        <AppUpdateResult update={update} />
      </Stack>
      <Modal opened={notesOpen} onClose={notes.close} title={t("Release notes")} size="lg">
        <div className="release-notes-modal-body" data-testid="release-notes-scroll"><AppReleaseNotes /></div>
      </Modal>
    </Paper>
  );
}
