import { enumLabel } from '../localization/translate';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from '../components/BackendAction';
import { useState } from 'react';
import { Alert, Badge, Button, Divider, FileButton, Group, Modal, Paper, Progress, SimpleGrid, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconAlertCircle, IconCalendarMonth, IconCamera, IconGauge, IconLogout, IconRefresh, IconTrash, IconWallet } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Cropper, { type Area } from 'react-easy-crop';
import { notifications } from '../lib/notifications';
import { api } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { asRecord, errorOf, type UsageLimitStatus } from '../types';
import { ErrorState, LoadingState } from '../components/States';
import { PageHeader } from '../components/PageHeader';
import { MobileAppVersion } from '../components/AppVersionDetails';
import { useAuth } from '../auth/AuthContext';
import { UserAvatar } from '../components/UserAvatar';
import { usagePresentation } from '../lib/usageFormatting';
import { useConfirmation } from '../components/ConfirmationProvider';
import { useAppEnvironment } from '../lib/environment';
import { IconAction } from '../components/IconAction';
import { LocalizationSettings } from '../components/LocalizationSettings';
import { AppearanceSettings } from '../components/AppearanceSettings';

const fileBase64 = (file: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(reader.error);
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
  reader.readAsDataURL(file);
});

const cropAvatar = (source: string, area: Area) => new Promise<Blob>((resolve, reject) => {
  const image = new Image();
  image.onerror = () => reject(new Error(t("The selected image could not be decoded.")));
  image.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const context = canvas.getContext('2d');
    if (!context) { reject(new Error(t("Image processing is unavailable."))); return; }
    context.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, 512, 512);
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error(t("The avatar could not be compressed."))), 'image/jpeg', 0.86);
  };
  image.src = source;
});

function ProfilePreferences({ mobile }: { mobile: boolean }) {
  if (mobile) return <><AppearanceSettings /><LocalizationSettings /></>;
  return <SimpleGrid className="profile-grid profile-settings-grid" type="container" cols={{ base: 1, '60rem': 3 }} spacing="lg" mt="lg">
    <AppearanceSettings embedded />
    <LocalizationSettings embedded />
  </SimpleGrid>;
}

export function ProfilePage() {
  useLocalization();
  const client = useQueryClient();
  const confirmDelete = useConfirmation();
  const { session, signOut, deleteAccount } = useAuth();
  const { environment } = useAppEnvironment();
  const query = useQuery({ queryKey: queryKeys.profile, queryFn: api.getProfile });
  const usage = useQuery({ queryKey: queryKeys.usage, queryFn: api.usageLimit });
  const profile = asRecord(query.data);
  const [cropOpened, cropModal] = useDisclosure(false);
  const [avatarSource, setAvatarSource] = useState('');
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [cropArea, setCropArea] = useState<Area | null>(null);
  const [avatarSaving, setAvatarSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const requestAccountDeletion = async () => {
    if (deletingAccount) return;
    if (!await confirmDelete({ title: t('Delete your account?'),
      message: t('Your account will be deactivated immediately and you will be signed out on all devices. An administrator may start deleting your server data earlier; otherwise deletion starts after 14 days. This cannot be undone. Files you downloaded or exported remain on your device.'),
      confirmLabel: t('Delete account') })) return;
    setDeletingAccount(true);
    try { await deleteAccount(); }
    catch (reason) { notifications.show({ color: 'red', message: errorOf(reason).message }); }
    finally { setDeletingAccount(false); }
  };
  const avatarKey = queryKeys.userAvatar(session?.userId ?? session?.email);
  const chooseAvatar = async (file: File | null) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { notifications.show({ color: 'red', get message() { return t("Avatar images may not exceed 5 MB."); } }); return; }
    if (avatarSource) URL.revokeObjectURL(avatarSource);
    setAvatarSource(URL.createObjectURL(file));
    setCrop({ x: 0, y: 0 });
    setZoom(1);
    setCropArea(null);
    cropModal.open();
  };
  const closeCrop = () => {
    cropModal.close();
    if (avatarSource) URL.revokeObjectURL(avatarSource);
    setAvatarSource('');
  };
  const uploadCrop = async () => {
    if (!cropArea || !avatarSource) return;
    setAvatarSaving(true);
    try {
      const blob = await cropAvatar(avatarSource, cropArea);
      const base64Data = await fileBase64(blob);
      await api.uploadAvatar('avatar.jpg', base64Data);
      client.setQueryData(avatarKey, { mediaType: 'image/jpeg', base64Data, fileName: 'avatar.jpg', sizeBytes: blob.size });
      closeCrop();
      await client.invalidateQueries({ queryKey: avatarKey, exact: true });
      notifications.show({ color: 'parrot', get message() { return t("Avatar updated."); } });
    } catch (reason) {
      notifications.show({ color: 'red', message: errorOf(reason).message });
    } finally {
      setAvatarSaving(false);
    }
  };
  const endSession = async () => {
    if (!await confirmDelete({ get title() { return t("Sign out?"); }, get message() { return t("You will need to sign in again to continue."); }, get confirmLabel() { return t("Sign out"); } })) return;
    setSigningOut(true);
    try {
      await signOut();
    } catch (reason) {
      notifications.show({ color: 'red', get title() { return t("Sign out failed"); }, message: errorOf(reason).message });
      setSigningOut(false);
    }
  };
  const mobile = environment?.surface === 'mobile';
  if (query.isLoading) return <div className="page">
    <PageHeader title={t("Profile")} />
    <LoadingState label={t("Loading your profile…")} />
    <ProfilePreferences mobile={mobile} />
  </div>;
  const usageValue = usage.data as UsageLimitStatus | undefined;
  const usageView = usageValue ? usagePresentation(usageValue) : undefined;
  const usageAccent = usageView?.state === 'Exceeded' ? 'red' : usageView?.state === 'Warning' ? 'orange' : 'parrot';
  const profileCard = <Paper component="section" aria-label={t("Profile")} className="glass-panel profile-account-card" p="xl"><Stack>
    <Group><UserAvatar size={72} color="accent" /><div><Title order={2}>{String(profile.displayName ?? profile.name ?? session?.email ?? 'User')}</Title><Text c="dimmed">{String(profile.email ?? session?.email ?? '')}</Text><Badge mt="xs" variant="light">{enumLabel(session?.role ?? 'User')}</Badge></div></Group>
    <Divider />
    <Group className="profile-account-actions"><FileButton accept="image/png,image/jpeg,image/webp" onChange={(file) => void chooseAvatar(file)}>{(props) => <IconAction {...props} label={t("Change avatar")} variant="light"><IconCamera size={17} /></IconAction>}</FileButton><BackendAction><IconAction label={t("Remove avatar")} color="red" variant="subtle" onClick={async () => {
      if (!await confirmDelete({ get title() { return t("Remove avatar?"); }, get message() { return t("Permanently remove your profile avatar?"); }, get confirmLabel() { return t("Remove avatar"); } })) return;
      try {
        await api.deleteAvatar();
        client.setQueryData(avatarKey, null);
        await client.invalidateQueries({ queryKey: avatarKey, exact: true });
        notifications.show({ color: 'parrot', get message() { return t("Avatar removed."); } });
      } catch (reason) {
        notifications.show({ color: 'red', message: errorOf(reason).message });
      }
    }}><IconTrash size={17} /></IconAction></BackendAction>
    <Button color="red" variant="light" leftSection={<IconLogout size={16} />} loading={signingOut} disabled={signingOut || deletingAccount} onClick={() => void endSession()}>{t("Sign out")}</Button>
    <BackendAction><Button className="profile-delete-account" color="red" variant="light" leftSection={<IconTrash size={16} />} loading={deletingAccount}
      disabled={deletingAccount || signingOut} onClick={() => void requestAccountDeletion()}>{t('Delete account')}</Button></BackendAction>
    </Group>
  </Stack></Paper>;
  const usageCard = <Paper component="section" aria-label={t("AGENT USAGE")} className="glass-panel profile-usage-card" p="lg">
    {!mobile && <Text className="profile-section-label" mb="sm">{t("AGENT USAGE")}</Text>}
    {usage.isLoading && <Group><ThemeIcon color="accent" variant="light" size="lg"><IconGauge size={20} /></ThemeIcon><Text fw={650}>{t("Loading usage information…")}</Text></Group>}
    {usage.error && <Group align="flex-start" wrap="nowrap"><ThemeIcon color="red" variant="light" size="lg"><IconAlertCircle size={20} /></ThemeIcon><div style={{ flex: 1 }}><Text fw={700}>{t("Usage information unavailable")}</Text><Text size="sm" c="dimmed">{errorOf(usage.error).message}</Text></div><Button aria-label={t("Retry usage information")} variant="subtle" size="xs" leftSection={<IconRefresh size={15} />} onClick={() => void usage.refetch()}>{t("Retry")}</Button></Group>}
    {usageView && !usage.error && <Group align="flex-start" wrap="nowrap">
      <ThemeIcon color={usageAccent} variant="light" size={52} radius="md"><IconGauge size={25} /></ThemeIcon>
      <Stack gap="sm" style={{ flex: 1, minWidth: 0 }}>
        <Group justify="space-between" align="flex-start"><div><Text fw={800} fz="lg">{usageView.kind === 'Money' ? t('Money limit') : usageView.kind === 'Tokens' ? t("Token limit") : t("Unlimited")}</Text><Text fw={650}>{usageView.usage}</Text></div><Badge color={usageAccent} variant="light">{enumLabel(usageView.state)}</Badge></Group>
        {usageView.kind !== 'Unlimited' && <Progress aria-label={t("Usage progress")} value={usageView.progress} color={usageAccent} radius="xl" size="sm" />}
        <Stack gap={6} className="profile-usage-details">
          <Group gap="sm" wrap="nowrap"><IconWallet size={17} /><Text size="sm">{t("Remaining:")} {usageView.remaining}</Text></Group>
          <Group gap="sm" wrap="nowrap"><IconCalendarMonth size={17} /><Text size="sm">{t("Period:")} {usageView.periodStart}  {t("to")} {usageView.periodEnd}</Text></Group>
        </Stack>
      </Stack>
    </Group>}
  </Paper>;
  return <div className="page">
    <PageHeader title={t("Profile")} />
    {query.error && <ErrorState error={query.error} />}
    {session?.warning && <Alert color="orange" mb="md">{session.warning}</Alert>}
    <SimpleGrid className={mobile ? undefined : "profile-grid"} type={mobile ? "media" : "container"} cols={mobile ? { base: 1, md: 2 } : { base: 1, '60rem': 2 }} spacing="lg">
      {profileCard}
      {mobile ? <Stack><Stack gap="xs"><Text className="profile-section-label">{t("AGENT USAGE")}</Text>{usageCard}</Stack></Stack> : usageCard}
    </SimpleGrid>
    <ProfilePreferences mobile={mobile} />
    {mobile && <MobileAppVersion />}
    <Modal opened={cropOpened} onClose={closeCrop} title={t("Crop avatar")} size="lg" closeOnClickOutside={false}>
      <div style={{ position: 'relative', height: 420, borderRadius: 10, overflow: 'hidden', background: 'var(--op-panel-strong)' }}><Cropper image={avatarSource} crop={crop} zoom={zoom} aspect={1} cropShape="round" showGrid={false} onCropChange={setCrop} onZoomChange={setZoom} onCropComplete={(_, pixels) => setCropArea(pixels)} /></div>
      <Stack mt="md"><input aria-label={t("Avatar zoom")} type="range" min="1" max="3" step="0.05" value={zoom} onChange={(event) => setZoom(Number(event.currentTarget.value))} /><Group justify="flex-end"><Button variant="subtle" onClick={closeCrop}>{t("Cancel")}</Button><BackendAction><Button loading={avatarSaving} disabled={!cropArea} onClick={() => void uploadCrop()}>{t("Crop and upload")}</Button></BackendAction></Group></Stack>
    </Modal>
  </div>;
}
