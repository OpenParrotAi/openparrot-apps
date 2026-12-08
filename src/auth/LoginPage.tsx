import { t } from '../localization/translate';
import { setLoginLanguage, useLocalization } from '../localization/store';
import { Select } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import { Alert, Anchor, Box, Button, Center, Group, Image, Loader, Modal, Paper, PasswordInput, Stack, Tabs, Text, TextInput, Title } from '@mantine/core';
import { IconAlertCircle, IconArrowRight } from '@tabler/icons-react';
import { useDisclosure } from '@mantine/hooks';
import { z } from 'zod';
import { useAuth } from './AuthContext';
import { api } from '../lib/ipc';
import { errorOf } from '../types';
import { useAppStatus } from '../lib/appStatus';

const credentials = z.object({ baseUrl: z.url(), email: z.email().max(256), password: z.string().min(1).max(256) });
const resetRequest = z.object({ baseUrl: z.url(), email: z.email().max(256) });
const resetRedemption = z.object({
  baseUrl: z.url(), token: z.string().trim().min(1).max(256), newPassword: z.string().min(8).max(256), confirmation: z.string().max(256),
}).refine((value) => value.newPassword === value.confirmation, { get message() { return t("Passwords do not match."); }, path: ['confirmation'] });

export function LoginPage() {
  const localization = useLocalization();
  const { session, sessionNotice, signOut, loading, signIn, refresh } = useAuth();
  const { checkCompatibility } = useAppStatus();
  const [baseUrl, setBaseUrl] = useState(session?.loginHint.baseUrl ?? 'https://openparrot.ai');
  const [email, setEmail] = useState(session?.loginHint.email ?? '');
  const [password, setPassword] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [resetTab, setResetTab] = useState<string | null>('request');
  const edited = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [resetError, setResetError] = useState('');
  const [resetNotice, setResetNotice] = useState('');
  const [resetOpened, reset] = useDisclosure(false);

  useEffect(() => {
    if (loading || edited.current) return;
    if (session?.loginHint.baseUrl) setBaseUrl(session.loginHint.baseUrl);
    if (session?.loginHint.email) setEmail(session.loginHint.email);
  }, [loading, session?.loginHint.baseUrl, session?.loginHint.email]);

  if (loading) return <Center h="100%"><Stack align="center"><Image src="/assets/images/openparrot-logo.png" w={84} h={84} fit="contain"/><Loader color="accent"/><Text c="dimmed">{t("Securing your session…")}</Text></Stack></Center>;

  const openReset = (tab: 'request' | 'redeem') => {
    setResetTab(tab);
    setResetError('');
    setResetNotice('');
    reset.open();
  };
  const submit = async () => {
    setError('');
    const parsed = credentials.safeParse({ baseUrl, email, password });
    if (!parsed.success) return setError(t("Enter a valid service URL, email address, and password."));
    setBusy(true);
    try {
      const compatibility = await checkCompatibility(baseUrl);
      if (compatibility.state === 'incompatible') return;
      await signIn(baseUrl, email, password);
    } catch (reason) { setError(errorOf(reason).message); } finally { setBusy(false); }
  };
  const requestPasswordReset = async () => {
    setResetError('');
    setResetNotice('');
    if (!resetRequest.safeParse({ baseUrl, email }).success) return setResetError(t("Enter a valid service URL and email address."));
    setBusy(true);
    try {
      setResetNotice(await api.requestPasswordReset({ baseUrl, email }));
      setResetTab('redeem');
    } catch (reason) { setResetError(errorOf(reason).message); } finally { setBusy(false); }
  };
  const redeemPasswordReset = async () => {
    setResetError('');
    setResetNotice('');
    const parsed = resetRedemption.safeParse({ baseUrl, token: resetToken, newPassword, confirmation });
    if (!parsed.success) return setResetError(t("Enter valid reset details."));
    setBusy(true);
    try {
      await api.redeemPasswordReset({ baseUrl, token: resetToken.trim(), newPassword });
      await refresh();
      setPassword('');
      setResetToken('');
      setNewPassword('');
      setConfirmation('');
      setNotice(t("Password reset. Sign in with your new password."));
      reset.close();
    } catch (reason) { setResetError(errorOf(reason).message); } finally { setBusy(false); }
  };

  return <Center data-testid="login-screen" mih="100%" p="xl"><Box w="100%" maw={440}>
    <Stack align="center" mb="xl"><Image src="/assets/images/openparrot-logo.png" w={74} h={74} fit="contain"/><Title className="brand-title" fz={42}>{t("OpenParrotAI")}</Title><Text c="dimmed">{t("Your agents, securely at your side.")}</Text></Stack>
    <Paper className="glass-panel" p={32}><Stack>
      <div><Title order={2}>{t("Welcome back")}</Title><Text c="dimmed" size="sm">{t("Connect to your OpenParrot service.")}</Text></div>
      {sessionNotice && <Alert color="orange" icon={<IconAlertCircle size={18}/>} title={t("Session notice")}>{sessionNotice}{sessionNotice === t("Signed out of this screen. Saved-session removal could not be confirmed. Retry signing out before closing the app.") && <Button mt="sm" variant="light" onClick={() => void signOut()}>{t("Retry sign out")}</Button>}</Alert>}
      {session?.warning && <Alert color="orange" title={t("Session storage")}><Stack><Text>{session.warning}</Text><Button variant="light" onClick={() => void signOut()}>{t("Retry sign out")}</Button></Stack></Alert>}
      {error && <Alert color="red" icon={<IconAlertCircle size={18}/>} title={t("Could not sign in")}>{error}</Alert>}
      {notice && <Alert color="accent">{notice}</Alert>}
      <TextInput label={t("Service URL")} value={baseUrl} onChange={(event) => { edited.current = true; setBaseUrl(event.currentTarget.value); }} placeholder={t("https://openparrot.example")} autoComplete="url" required/>
      <TextInput label={t("Email")} value={email} maxLength={256} onChange={(event) => { edited.current = true; setEmail(event.currentTarget.value); }} type="email" autoComplete="username" required/>
      <Select aria-label={t("Language / Sprache")} label={t("Language / Sprache")} value={localization.language} allowDeselect={false} data={[{ value: 'en', get label() { return t("English"); } }, { value: 'de', get label() { return t("Deutsch"); } }]} onChange={(value) => { if (value === 'en' || value === 'de') setLoginLanguage(value); }} /><PasswordInput label={t("Password")} value={password} maxLength={256} onChange={(event) => setPassword(event.currentTarget.value)} autoComplete="current-password" required onKeyDown={(event) => { if (event.key === 'Enter') void submit(); }}/>
      <Button size="md" loading={busy} onClick={submit} rightSection={<IconArrowRight size={18}/>}>{t("Sign in")}</Button>
      <Group justify="space-between"><Anchor component="button" size="sm" onClick={() => openReset('request')}>{t("Forgot your password?")}</Anchor><Anchor component="button" size="sm" onClick={() => openReset('redeem')}>{t("Enter reset token")}</Anchor></Group>
    </Stack></Paper>
    <Modal opened={resetOpened} onClose={reset.close} title={t("Reset password")}>
      <Tabs value={resetTab} onChange={setResetTab} keepMounted={false}>
        <Tabs.List grow><Tabs.Tab value="request">{t("Request token")}</Tabs.Tab><Tabs.Tab value="redeem">{t("Enter token")}</Tabs.Tab></Tabs.List>
        <Stack mt="md">
          {resetError && <Alert color="red" icon={<IconAlertCircle size={18}/>}>{resetError}</Alert>}
          {resetNotice && <Alert color="accent">{resetNotice}</Alert>}
          <TextInput label={t("Service URL")} value={baseUrl} onChange={(event) => setBaseUrl(event.currentTarget.value)} placeholder={t("https://openparrot.example")} required/>
        </Stack>
        <Tabs.Panel value="request"><Stack mt="md"><Text size="sm" c="dimmed">{t("The service sends a short-lived token if this account exists.")}</Text><TextInput label={t("Email")} value={email} maxLength={256} onChange={(event) => setEmail(event.currentTarget.value)} type="email" required/><Button loading={busy} onClick={requestPasswordReset}>{t("Send reset instructions")}</Button></Stack></Tabs.Panel>
        <Tabs.Panel value="redeem"><Stack mt="md"><Text size="sm" c="dimmed">{t("Paste the token from your email and choose a new password.")}</Text><TextInput label={t("Reset token")} value={resetToken} maxLength={256} onChange={(event) => setResetToken(event.currentTarget.value)} autoComplete="one-time-code" required/><PasswordInput label={t("New password")} value={newPassword} maxLength={256} onChange={(event) => setNewPassword(event.currentTarget.value)} autoComplete="new-password" required/><PasswordInput label={t("Confirm new password")} value={confirmation} maxLength={256} onChange={(event) => setConfirmation(event.currentTarget.value)} autoComplete="new-password" required/><Button loading={busy} onClick={redeemPasswordReset}>{t("Reset password")}</Button></Stack></Tabs.Panel>
      </Tabs>
    </Modal>
  </Box></Center>;
}
