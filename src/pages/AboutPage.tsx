import { Button, Group, Paper, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { IconRefresh } from '@tabler/icons-react';
import { useEffect } from 'react';
import { AppReleaseNotes, AppUpdateResult, AppVersionDetails } from '../components/AppVersionDetails';
import { PageHeader } from '../components/PageHeader';
import { useAppStatus } from '../lib/appStatus';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';

export function AboutPage({ isActive = true }: { isActive?: boolean }) {
  useLocalization();
  const { update, checkingUpdates, checkForUpdates } = useAppStatus();
  useEffect(() => {
    if (isActive) void checkForUpdates({ reuseInFlight: true });
  }, [checkForUpdates, isActive]);

  return (
    <div className="page">
      <PageHeader title={t("About OpenParrotAI")} />
      <Stack gap="lg" maw={1120}>
        <SimpleGrid type="container" cols={{ base: 1, '40rem': 2 }} spacing="lg">
          <Paper component="section" aria-labelledby="about-version" className="glass-panel" p="lg">
            <Title id="about-version" order={2} size="h4" mb="md">{t("App version")}</Title>
            <AppVersionDetails />
          </Paper>
          <Paper component="section" aria-labelledby="about-updates" className="glass-panel" p="lg">
            <Stack gap="sm">
              <Group justify="space-between" gap="xs">
                <Title id="about-updates" order={2} size="h4">{t("Update status")}</Title>
                <Button size="compact-sm" variant="light" leftSection={<IconRefresh size={15} />} loading={checkingUpdates} onClick={() => void checkForUpdates({ reuseInFlight: true })}>
                  {t("Check for updates")}
                </Button>
              </Group>
              <div role="status">
                {checkingUpdates && <Text size="sm" c="dimmed">{t("Checking for updates…")}</Text>}
                <AppUpdateResult update={update} />
              </div>
            </Stack>
          </Paper>
        </SimpleGrid>
        <Paper component="section" aria-labelledby="about-release-notes" className="glass-panel" p="lg">
          <Title id="about-release-notes" order={2} size="h4">{t("Release notes")}</Title>
          <AppReleaseNotes inline />
        </Paper>
      </Stack>
    </div>
  );
}
