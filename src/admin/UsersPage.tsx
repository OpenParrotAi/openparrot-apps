import { enumLabel } from '../localization/translate';
import { formatMoney } from '../localization/format';
import { formatDateTime as localizeFormatDateTime, numberInputProps, formatNumber as localizeFormatNumber } from '../localization/format';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { useDraftHydration } from '../lib/useDraftHydration';
import { BackendAction } from '../components/BackendAction';
import { VaultPreferencesForm } from '../components/PersonalVaultSettings';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Avatar, Badge, Box, Button, Card, Group, Loader, Modal, MultiSelect, NumberInput, Progress, ScrollArea, SegmentedControl, Select, Slider, Stack, Switch, Table, Text, Textarea, TextInput, PasswordInput } from '@mantine/core';
import { notifications } from '../lib/notifications';
import { useDisclosure } from '@mantine/hooks';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconAdjustments, IconAlertCircle, IconMail, IconNotebook, IconPhoto, IconPlus, IconRefresh, IconRobot, IconTrash } from '@tabler/icons-react';
import Cropper, { type Area } from 'react-easy-crop';
import 'react-easy-crop/react-easy-crop.css';
import { api } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { MarkdownEditor, type MarkdownEditorMode } from '../components/MarkdownEditor';
import { asList, asRecord, errorOf, type AdminUser, type Agent, type EmailAccountRecord, type JsonRecord, type TelegramChannelRecord, type UsageLimitStatus, type UserWorkspaceProfile } from '../types';
import { AdminPageHeader } from './AdminPage';
import { useConfirmation } from '../components/ConfirmationProvider';
import { providerDisplayName } from '../lib/providers';
import { IconAction } from '../components/IconAction';

const field = (record: JsonRecord, ...keys: string[]) => keys.map((key) => record[key]).find((value) => value !== undefined && value !== null);
const string = (record: JsonRecord, ...keys: string[]) => String(field(record, ...keys) ?? '');
const bool = (record: JsonRecord, ...keys: string[]) => { const value = field(record, ...keys); return value === true || String(value).toLowerCase() === 'true'; };
const normalizeUser = (value: unknown): AdminUser => { const row = asRecord(value); return { ...row, userId: string(row, 'userId', 'UserId', 'id', 'Id'), email: string(row, 'email', 'Email'), displayName: string(row, 'displayName', 'DisplayName', 'name', 'Name') || string(row, 'email', 'Email'), role: string(row, 'role', 'Role') || 'User', disabled: bool(row, 'disabled', 'Disabled'), createdAt: string(row, 'createdAt', 'CreatedAt'), avatarUpdatedAt: string(row, 'avatarUpdatedAt', 'AvatarUpdatedAt') || null, erasure: field(row, 'erasure', 'Erasure') as AdminUser['erasure'] }; };
const normalizeAgent = (value: unknown): Agent => { const row = asRecord(value); return { ...row, agentId: string(row, 'agentId', 'AgentId', 'id', 'Id'), displayName: string(row, 'displayName', 'DisplayName', 'name', 'Name'), description: string(row, 'description', 'Description'), kind: (string(row, 'kind', 'Kind') || 'UserAgent') as Agent['kind'], ownerUserId: field(row, 'ownerUserId', 'OwnerUserId') ?? null, provider: string(row, 'provider', 'Provider'), model: string(row, 'model', 'Model') }; };
const formatDate = (value?: string | null) => { if (!value) return '—'; const date = new Date(value); return Number.isNaN(date.getTime()) ? '—' : localizeFormatDateTime(date); };
const rows = <T,>(value: unknown, ...keys: string[]) => asList<T>(value, ...keys);

function ErrorAlert({ title, error }: { title: string; error: unknown }) {
  useLocalization(); return <Alert color="red" icon={<IconAlertCircle size={17} />} title={title}>{errorOf(error).message}</Alert>; }

function AdminUserAvatar({ user, size = 34 }: { user: AdminUser; size?: number }) {
  useLocalization();
  const query = useQuery({ queryKey: ['admin', 'user-avatar', user.userId, user.avatarUpdatedAt], queryFn: () => api.adminFetchUserAvatar(user.userId), retry: false, staleTime: Number.POSITIVE_INFINITY });
  const source = query.data?.base64Data ? `data:${query.data.mediaType};base64,${query.data.base64Data}` : undefined;
  return <Avatar src={source} size={size} alt={t("{arg0} avatar", { arg0: user.displayName })}>{user.displayName.slice(0, 1).toUpperCase()}</Avatar>;
}

export function UsersPage() {
  useLocalization();
  const queryClient = useQueryClient();
  const confirmDelete = useConfirmation();
  const usersQuery = useQuery({ queryKey: ['admin', 'users'], queryFn: api.adminListUsers, refetchInterval: 30_000 });
  const agentsQuery = useQuery({ queryKey: queryKeys.adminAgents, queryFn: api.adminListAgents });
  const telegramQuery = useQuery({ queryKey: ['admin', 'telegram-channels'], queryFn: api.adminListTelegramChannels });
  const emailQuery = useQuery({ queryKey: ['admin', 'email-accounts'], queryFn: api.adminListEmailAccounts });
  const users = useMemo(() => rows(usersQuery.data, 'users', 'Users', 'items', 'Items').map(normalizeUser).filter((user) => user.userId), [usersQuery.data]);
  const agents = useMemo(() => rows(agentsQuery.data, 'agents', 'Agents', 'items', 'Items').map(normalizeAgent).filter((agent) => agent.agentId), [agentsQuery.data]);
  const telegram = rows<TelegramChannelRecord>(telegramQuery.data, 'channels', 'Channels', 'items', 'Items');
  const emails = rows<EmailAccountRecord>(emailQuery.data, 'accounts', 'Accounts', 'items', 'Items');
  const assignments = useQueries({ queries: users.map((user) => ({ queryKey: ['admin', 'users', user.userId, 'assignments'], queryFn: () => api.adminGetUserAssignments(user.userId), staleTime: 30_000 })) });
  const [createOpened, createModal] = useDisclosure(false);
  const [agentUser, setAgentUser] = useState<AdminUser | null>(null);
  const [vaultUser, setVaultUser] = useState<AdminUser | null>(null);
  const [channelUser, setChannelUser] = useState<AdminUser | null>(null);
  const [avatarUser, setAvatarUser] = useState<AdminUser | null>(null);
  const enabledAdmins = users.filter((user) => user.role.toLowerCase() === 'admin' && !user.disabled).length;
  const refresh = () => Promise.all([usersQuery.refetch(), agentsQuery.refetch(), telegramQuery.refetch(), emailQuery.refetch(), ...assignments.map((query) => query.refetch())]);
  const update = useMutation({ mutationFn: ({ userId, body }: { userId: string; body: JsonRecord }) => api.adminUpdateUser(userId, body), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'users'] }), onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  const remove = useMutation({ mutationFn: (userId: string) => api.adminDeleteUser(userId), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'users'] }), onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  const resetPassword = useMutation({ mutationFn: (user: AdminUser) => api.adminIssuePasswordReset(user.userId, { note: 'Admin-triggered reset from Tauri desktop' }), onSuccess: () => notifications.show({ color: 'teal', get message() { return t("Password reset instructions were dispatched."); } }), onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });

  if (usersQuery.isLoading) return <Group justify="center" py="xl"><Loader /></Group>;
  return <Stack gap="lg">
    <AdminPageHeader title={t("Users")} action={<Group><IconAction label={t("Refresh users")} variant="light" loading={[usersQuery, agentsQuery, telegramQuery, emailQuery].some((query) => query.isFetching)} onClick={() => void refresh()}><IconRefresh size={17} /></IconAction><IconAction label={t("New user")} onClick={createModal.open}><IconPlus size={17} /></IconAction></Group>} />
    {usersQuery.isError && <ErrorAlert title={t("Failed to load users")} error={usersQuery.error} />}
    <Card className="glass-panel admin-card" p="sm"><Table.ScrollContainer minWidth={1120}><Table stickyHeader highlightOnHover verticalSpacing="sm"><Table.Thead><Table.Tr><Table.Th>{t("Email")}</Table.Th><Table.Th>{t("Avatar")}</Table.Th><Table.Th>{t("Display name")}</Table.Th><Table.Th>{t("Channels")}</Table.Th><Table.Th>{t("Role")}</Table.Th><Table.Th>{t("Enabled")}</Table.Th><Table.Th>{t("Created")}</Table.Th><Table.Th ta="right">{t("Actions")}</Table.Th></Table.Tr></Table.Thead><Table.Tbody>{users.map((user, index) => {
      const isLastAdmin = user.role.toLowerCase() === 'admin' && !user.disabled && enabledAdmins <= 1;
      const assigned = assignments[index]?.data?.agentIds ?? [];
      const agentCount = assigned.filter((id) => agents.some((agent) => agent.agentId === id && (agent.kind ?? 'UserAgent') === 'UserAgent')).length;
      const telegramCount = telegram.filter((channel) => rows<{ userId?: string }>(asRecord(channel).allowedUsers).some((allowed) => string(asRecord(allowed), 'userId', 'UserId') === user.userId)).length;
      const mailCount = emails.filter((account) => string(asRecord(account), 'ownerUserId', 'OwnerUserId') === user.userId).length;
      return <Table.Tr key={user.userId}><Table.Td><Text fw={500}>{user.email}</Text><Text size="xs" c="dimmed">{user.userId}</Text></Table.Td><Table.Td><Group gap="xs" wrap="nowrap"><AdminUserAvatar user={user} /><IconAction variant="light" label={t("Change avatar for {arg0}", { arg0: user.email })} onClick={() => setAvatarUser(user)}><IconPhoto size={16} /></IconAction></Group></Table.Td><Table.Td>{user.displayName}{user.erasure && <Stack gap={2} mt="xs">
        <Badge color={user.erasure.status === 'dead-letter' || user.erasure.slaBreached ? 'red' : 'orange'}>{t(user.erasure.status === 'pending' ? 'Waiting for data deletion' : user.erasure.status === 'running' ? 'Data deletion is in progress.' : user.erasure.status === 'retrying' ? 'Data deletion is being retried' : user.erasure.status === 'completed' ? 'Data deletion completed' : 'Data deletion failed')}</Badge>
        {user.erasure.status === 'pending' && !user.erasure.startedAt && user.erasure.automaticStartAt && <Text size="xs">{t('Data deletion starts automatically at {date}.', { date: formatDate(user.erasure.automaticStartAt) })}</Text>}
        {user.erasure.startedAt && <Text size="xs">{t('Data deletion started at {date}.', { date: formatDate(user.erasure.startedAt) })}</Text>}
        {(user.erasure.lastErrorCode || user.erasure.slaBreached) && <Text size="xs" c="red">{t('Data deletion needs administrator attention.')}</Text>}
        {user.erasure.slaBreached && <Text size="xs" c="red">{t('Data deletion is overdue.')}</Text>}
        {user.erasure.lastErrorCode && <Text size="xs" c="red">{t('Last cleanup error: {code}', { code: user.erasure.lastErrorCode })}</Text>}
      </Stack>}</Table.Td><Table.Td><Group gap={6}><Badge variant="light" color={agentCount ? 'blue' : 'red'}>{t("AG")} {assignments[index]?.isLoading ? '…' : agentCount}</Badge><Badge variant="light">{t("TG")} {telegramCount}</Badge><Badge variant="light">{t("MAIL")} {mailCount}</Badge></Group></Table.Td><Table.Td><Select size="xs" w={110} value={user.role} data={['User', 'Admin'].map((value) => ({ value, label: enumLabel(value) }))} disabled={update.isPending || isLastAdmin || Boolean(user.erasure)} onChange={(role) => role && update.mutate({ userId: user.userId, body: { role } })} /></Table.Td><Table.Td><BackendAction><Switch aria-label={t("Enabled for {arg0}", { arg0: user.email })} checked={!user.disabled} disabled={update.isPending || isLastAdmin || Boolean(user.erasure)} onChange={(event) => update.mutate({ userId: user.userId, body: { disabled: !event.currentTarget.checked } })} /></BackendAction></Table.Td><Table.Td><Text size="sm" c="dimmed">{formatDate(user.createdAt)}</Text></Table.Td><Table.Td><Group gap="xs" justify="flex-end" wrap="nowrap"><IconAction variant="light" label={t("Manage agents for {arg0}", { arg0: user.email })} onClick={() => setAgentUser(user)}><IconRobot size={16} /></IconAction><IconAction variant="light" label={t("Personal Vault settings for {arg0}", { arg0: user.email })} onClick={() => setVaultUser(user)}><IconNotebook size={16} /></IconAction><IconAction variant="light" label={t("Manage channels for {arg0}", { arg0: user.email })} onClick={() => setChannelUser(user)}><IconAdjustments size={16} /></IconAction><BackendAction><IconAction variant="light" label={t("Send password reset to {arg0}", { arg0: user.email })} loading={resetPassword.isPending} onClick={() => resetPassword.mutate(user)}><IconMail size={16} /></IconAction></BackendAction><BackendAction><IconAction color="red" variant="light" label={user.erasure ? t(user.erasure.status === 'dead-letter' ? 'Retry data deletion' : 'Start data deletion now') : t("Delete {arg0}", { arg0: user.email })} disabled={isLastAdmin || user.erasure?.status === 'running'} loading={remove.isPending} onClick={async () => { if (await confirmDelete({ title: t('Data deletion'), message: t('Start deleting all server data for {email} now? This cannot be undone.', { email: user.email }) })) remove.mutate(user.userId); }}><IconTrash size={16} /></IconAction></BackendAction></Group></Table.Td></Table.Tr>;
    })}{!users.length && <Table.Tr><Table.Td colSpan={8}><Text c="dimmed" ta="center" py="lg">{t("No users yet.")}</Text></Table.Td></Table.Tr>}</Table.Tbody></Table></Table.ScrollContainer></Card>
    <CreateUserModal opened={createOpened} onClose={createModal.close} />
    <AvatarModal user={avatarUser} onClose={() => setAvatarUser(null)} />
    <ManageAgentsModal user={agentUser} users={users} agents={agents} onClose={() => setAgentUser(null)} />
    <ManageVaultsModal user={vaultUser} onClose={() => setVaultUser(null)} />
    <ManageChannelsModal user={channelUser} users={users} telegram={telegram} emails={emails} onClose={() => setChannelUser(null)} />
  </Stack>;
}

function CreateUserModal({ opened, onClose }: { opened: boolean; onClose(): void }) {
  useLocalization();
  const queryClient = useQueryClient(); const [email, setEmail] = useState(''); const [displayName, setDisplayName] = useState(''); const [password, setPassword] = useState(''); const [role, setRole] = useState('User');
  const create = useMutation({ mutationFn: () => api.adminCreateUser({ email: email.trim(), displayName: displayName.trim(), password, role }), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['admin', 'users'] }); setEmail(''); setDisplayName(''); setPassword(''); onClose(); notifications.show({ color: 'teal', get message() { return t("User created."); } }); }, onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  return <Modal opened={opened} onClose={onClose} title={t("New user")} centered><Stack><TextInput label={t("Email")} type="email" required maxLength={256} value={email} onChange={(event) => setEmail(event.currentTarget.value)} /><TextInput label={t("Display name")} required value={displayName} onChange={(event) => setDisplayName(event.currentTarget.value)} /><PasswordInput label={t("Temporary password")} required minLength={8} maxLength={256} value={password} onChange={(event) => setPassword(event.currentTarget.value)} /><Select label={t("Role")} value={role} data={['User', 'Admin'].map((value) => ({ value, label: enumLabel(value) }))} onChange={(value) => setRole(value ?? 'User')} /><Group justify="flex-end"><Button variant="subtle" onClick={onClose}>{t("Cancel")}</Button><BackendAction><Button loading={create.isPending} disabled={!email.trim() || !displayName.trim() || password.length < 8 || password.length > 256} onClick={() => create.mutate()}>{t("Create user")}</Button></BackendAction></Group></Stack></Modal>;
}

const fileBase64 = (file: File) => new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onerror = () => reject(reader.error); reader.onload = () => resolve(String(reader.result).split(',')[1] ?? ''); reader.readAsDataURL(file); });
function AvatarModal({ user, onClose }: { user: AdminUser | null; onClose(): void }) {
  useLocalization();
  const confirmDelete = useConfirmation();
  const queryClient = useQueryClient(); const input = useRef<HTMLInputElement>(null); const [file, setFile] = useState<File>(); const [url, setUrl] = useState(''); const [crop, setCrop] = useState({ x: 0, y: 0 }); const [zoom, setZoom] = useState(1); const [area, setArea] = useState<Area>();
  useEffect(() => { if (!file) { setUrl(''); return; } const next = URL.createObjectURL(file); setUrl(next); return () => URL.revokeObjectURL(next); }, [file]);
  useEffect(() => { if (!user) { setFile(undefined); setArea(undefined); setZoom(1); } }, [user]);
  const upload = useMutation({ mutationFn: async () => { if (!user || !file || !area) throw new Error(t("Choose and crop an image.")); return api.adminUploadUserAvatar(user.userId, file.name, await fileBase64(file), { cropX: Math.round(area.x), cropY: Math.round(area.y), cropSize: Math.round(Math.min(area.width, area.height)) }); }, onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['admin', 'users'] }); await queryClient.invalidateQueries({ queryKey: ['admin', 'user-avatar', user?.userId] }); onClose(); }, onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  const remove = useMutation({ mutationFn: () => api.adminDeleteUserAvatar(user!.userId), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['admin', 'user-avatar', user?.userId] }); onClose(); }, onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  if (!user) return null;
  const choose = (candidate?: File) => { if (!candidate) return; if (!['image/gif', 'image/png', 'image/jpeg'].includes(candidate.type) || candidate.size > 5 * 1024 * 1024) return notifications.show({ color: 'red', get message() { return t("Choose a GIF, PNG, or JPEG image below 5 MB."); } }); setFile(candidate); setArea(undefined); };
  return <Modal opened onClose={onClose} title={t("Avatar for {arg0}", { arg0: user.displayName })} size="lg" centered><Stack><input ref={input} hidden type="file" accept="image/gif,image/png,image/jpeg" onChange={(event) => choose(event.currentTarget.files?.[0])} /><Box className="admin-drop-zone" onClick={() => input.current?.click()} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); choose(event.dataTransfer.files[0]); }}><Text fw={650}>{t("Drop an image or choose a file")}</Text><Text size="sm" c="dimmed">{t("GIF, PNG, or JPEG · 5 MB maximum")}</Text><Text size="sm" c="dimmed">{t("Animated images are saved as a still image of the first frame.")}</Text></Box>{url && <><Box h={340} pos="relative"><Cropper image={url} crop={crop} zoom={zoom} aspect={1} onCropChange={setCrop} onZoomChange={setZoom} onCropComplete={(_cropped, pixels) => setArea(pixels)} /></Box><Slider aria-label={t("Avatar zoom")} min={1} max={3} step={0.05} value={zoom} onChange={setZoom} /></>}<Group justify="space-between"><BackendAction><Button color="red" variant="subtle" loading={remove.isPending} onClick={async () => { if (await confirmDelete({ get title() { return t("Remove avatar?"); }, message: t("Remove {arg0}'s avatar?", { arg0: user.displayName }), get confirmLabel() { return t("Remove avatar"); } })) remove.mutate(); }}>{t("Remove avatar")}</Button></BackendAction><Group><Button variant="subtle" onClick={onClose}>{t("Cancel")}</Button><BackendAction><Button loading={upload.isPending} disabled={!file || !area} onClick={() => upload.mutate()}>{t("Save avatar")}</Button></BackendAction></Group></Group></Stack></Modal>;
}

function ManageAgentsModal({ user, users, agents, onClose }: { user: AdminUser | null; users: AdminUser[]; agents: Agent[]; onClose(): void }) {
  useLocalization();
  const queryClient = useQueryClient(); const assignments = useQuery({ queryKey: ['admin', 'users', user?.userId, 'assignments'], queryFn: () => api.adminGetUserAssignments(user!.userId), enabled: Boolean(user) }); const usage = useQuery({ queryKey: ['admin', 'users', user?.userId, 'usage'], queryFn: () => api.adminGetUserUsage(user!.userId), enabled: Boolean(user) });
  const [selected, setSelected] = useState<string[]>(); const [kind, setKind] = useState('Unlimited'); const [limit, setLimit] = useState<number | string>(''); const [memoryAgent, setMemoryAgent] = useState<Agent | null>(null);
  useDraftHydration(user?.userId ?? "", assignments.isSuccess, () => { if (assignments.data) setSelected(assignments.data.agentIds ?? []); }, [selected]);
  useDraftHydration(user?.userId ?? "", usage.isSuccess, () => { const status = usage.data; if (!status) return; const nextKind = String(status.kind ?? 'Unlimited'); setKind(nextKind === 'Money' ? 'Money' : nextKind); setLimit(nextKind === 'Tokens' ? status.tokenLimit ?? '' : nextKind === 'Money' ? status.moneyLimit ?? '' : ''); }, [kind, limit]);
  const save = useMutation({ mutationFn: async () => { const numeric = Number(limit); const usageBody = { kind, currencyCode: String(usage.data?.currencyCode ?? 'USD'), tokenLimit: kind === 'Tokens' ? numeric : null, moneyLimit: kind === 'Money' ? numeric : null }; await Promise.all([api.adminSaveUserAssignments(user!.userId, Array.from(new Set([...(selected ?? []), ...grandfathered]))), api.adminSaveUserUsage(user!.userId, usageBody)]); }, onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['admin', 'users', user?.userId] }); onClose(); notifications.show({ color: 'teal', get message() { return t("Agent access and usage limit saved."); } }); }, onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  const reset = useMutation({ mutationFn: () => api.adminResetUserUsage(user!.userId), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'users', user?.userId, 'usage'] }), onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  if (!user) return null;
  const userAgents = agents.filter((agent) => (agent.kind ?? 'UserAgent') === 'UserAgent'); const grandfathered = (assignments.data?.agentIds ?? []).filter((id) => agents.some((agent) => agent.agentId === id && agent.kind === 'BackofficeAgent')); const options = userAgents.map((agent) => ({ value: agent.agentId, label: agent.displayName ?? agent.agentId, disabled: Boolean(agent.ownerUserId && agent.ownerUserId !== user.userId) })); const validLimit = kind === 'Unlimited' || Number(limit) > 0; const status = usage.data as UsageLimitStatus | undefined;
  return <><Modal opened onClose={onClose} title={t("Manage agents for {arg0}", { arg0: user.displayName })} size="lg" centered scrollAreaComponent={ScrollArea.Autosize}><Stack><Text c="dimmed" size="sm">{t("Select exactly which agents this user may use. An empty selection means the user cannot use any agents.")}</Text>{(assignments.isLoading || usage.isLoading) && <Loader size="sm" />}{assignments.isError && <ErrorAlert title={t("Failed to load assignments")} error={assignments.error} />}{usage.isError && <ErrorAlert title={t("Failed to load usage")} error={usage.error} />}<MultiSelect label={t("Allowed agents")} searchable clearable data={options} value={(selected ?? []).filter((id) => userAgents.some((agent) => agent.agentId === id))} onChange={setSelected} /><Card withBorder><Stack gap="xs"><Text fw={650}>{t("Available agents")}</Text>{userAgents.map((agent) => { const owner = users.find((candidate) => candidate.userId === agent.ownerUserId); const blocked = Boolean(agent.ownerUserId && agent.ownerUserId !== user.userId); return <Group key={agent.agentId} justify="space-between" wrap="nowrap"><Stack gap={2}><Group gap="xs"><Text fw={600}>{agent.displayName}</Text>{owner && <Badge color={blocked ? 'red' : 'gray'} variant="light">{blocked ? t("Private to {arg0}", { arg0: owner.displayName }) : t("Private agent")}</Badge>}</Group><Text size="xs" c={blocked ? 'red' : 'dimmed'}>{agent.description || t("No description provided.")}</Text></Stack><Group gap="xs" wrap="nowrap"><Badge variant="light">{agent.provider ? providerDisplayName(String(agent.provider)) : '—'}</Badge><Badge variant="outline">{String(agent.model || '—')}</Badge><IconAction variant="subtle" label={t("Edit memory for {arg0}", { arg0: agent.displayName })} disabled={blocked || !(selected ?? []).includes(agent.agentId)} onClick={() => setMemoryAgent(agent)}><IconNotebook size={15} /></IconAction></Group></Group>; })}</Stack></Card><Card withBorder><Stack gap="sm"><Group justify="space-between"><Stack gap={2}><Text fw={650}>{t("Usage Limit")}</Text><Text size="xs" c="dimmed">{t("Monthly reset:")} {formatDate(status?.nextAutomaticResetUtc)}</Text></Stack><BackendAction><Button size="xs" variant="light" loading={reset.isPending} onClick={() => reset.mutate()}>{t("Reset current month")}</Button></BackendAction></Group><SegmentedControl fullWidth value={kind} onChange={setKind} data={[{ value: 'Unlimited', get label() { return t("Unlimited"); } }, { value: 'Tokens', get label() { return t("Tokens"); } }, { value: 'Money', get label() { return t("Money limit"); } }]} />{kind !== 'Unlimited' && <NumberInput {...numberInputProps()} label={kind === 'Tokens' ? t("Monthly token limit") : t('Monthly money limit')} min={kind === 'Tokens' ? 1 : 0.000001}  prefix={kind === 'Money' ? `${status?.currencyCode ?? 'USD'} ` : undefined} value={limit} onChange={setLimit} error={!validLimit ? t("Enter a positive limit.") : undefined} />}{status && <Stack gap={5}><Group justify="space-between"><Text size="sm">{localizeFormatNumber(Number(status.totalTokens ?? 0))}  {t("tokens")} · {formatMoney(Number(status.estimatedCost ?? 0), String(status.currencyCode ?? 'USD'))}</Text><Badge>{enumLabel(String(status.state ?? status.kind))}</Badge></Group>{status.kind !== 'Unlimited' && <Progress value={Math.min(100, Math.max(0, Number(status.usageRatio ?? 0) * 100))} />}</Stack>}</Stack></Card><BackendAction><Button loading={save.isPending} disabled={!validLimit || assignments.isLoading || usage.isLoading} onClick={() => save.mutate()}>{t("Save access")}</Button></BackendAction></Stack></Modal><MemoryModal user={user} agent={memoryAgent} onClose={() => setMemoryAgent(null)} /></>;
}

function MemoryModal({ user, agent, onClose }: { user: AdminUser; agent: Agent | null; onClose(): void }) {
  useLocalization();
  const confirmDelete = useConfirmation(); const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['admin', 'memory', user.userId, agent?.agentId], queryFn: () => api.adminGetUserAgentMemory(agent!.agentId, user.userId), enabled: Boolean(agent) });
  const [value, setValue] = useState(''); const [mode, setMode] = useState<MarkdownEditorMode>('visual');
  useDraftHydration(`${user.userId}:${agent?.agentId ?? ""}`, Boolean(agent) && query.isSuccess, () => { if (query.data) { const row = asRecord(query.data); setValue(string(row, 'memory', 'Memory', 'content', 'Content')); } }, [value]);
  const save = useMutation({ mutationFn: () => api.adminSaveUserAgentMemory(agent!.agentId, user.userId, value), onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['admin', 'memory', user.userId, agent?.agentId] }); onClose(); }, onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  const remove = useMutation({ mutationFn: () => api.adminDeleteUserAgentMemory(agent!.agentId, user.userId), onSuccess: () => { setValue(''); void queryClient.invalidateQueries({ queryKey: ['admin', 'memory', user.userId, agent?.agentId] }); }, onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) });
  if (!agent) return null;
  return <Modal opened onClose={onClose} title={t("Memory: {arg0} ↔ {arg1}", { arg0: user.displayName, arg1: agent.displayName })} size="xl"><Stack>{query.isLoading ? <Loader /> : <MarkdownEditor enableVisualMode value={value} onChange={setValue} mode={mode} onModeChange={setMode} height="420px" editorLabel={t("User agent memory Markdown editor")} />}<Group><BackendAction><Button loading={save.isPending} onClick={() => save.mutate()}>{t("Save")}</Button></BackendAction><BackendAction><Button color="red" variant="light" loading={remove.isPending} onClick={async () => { if (await confirmDelete({ get title() { return t("Clear agent memory?"); }, message: t("Permanently clear {arg0}'s memory for {arg1}?", { arg0: user.displayName, arg1: agent.displayName }), get confirmLabel() { return t("Clear memory"); } })) remove.mutate(); }}>{t("Clear memory")}</Button></BackendAction></Group></Stack></Modal>;
}

function ManageVaultsModal({ user, onClose }: { user: AdminUser | null; onClose(): void }) {
  useLocalization();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['admin', 'vaults', user?.userId], queryFn: () => api.adminListUserVaults(user!.userId), enabled: Boolean(user) });
  const selected = rows<UserWorkspaceProfile>(query.data, 'vaults', 'Vaults', 'items', 'Items').find((vault) => vault.isRuntimePersonalVault);
  const [agentMode, setAgentMode] = useState<'none' | 'readOnly' | 'readWrite'>('none');
  const [allowed, setAllowed] = useState('');
  const [denied, setDenied] = useState('');
  useDraftHydration(`${user?.userId}:${selected?.workspaceId}`, Boolean(selected), () => {
    if (!selected) return;
    setAgentMode(selected.agentAccessMode ?? (selected.accessMode === 'readWrite' ? 'readWrite' : 'readOnly'));
    setAllowed((selected.allowedWriteFolders ?? []).join('\n'));
    setDenied((selected.deniedFolders ?? []).join('\n'));
  }, [agentMode, allowed, denied]);
  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['admin', 'vaults', user?.userId] });
    await queryClient.invalidateQueries({ queryKey: ['personal-vault'] });
    await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
  };
  const save = useMutation({ mutationFn: () => api.adminSaveVaultPolicy(user!.userId, {
    agentAccessMode: agentMode,
    allowedWriteFolders: allowed.split('\n').map((line) => line.trim()).filter(Boolean),
    deniedFolders: denied.split('\n').map((line) => line.trim()).filter(Boolean),
  }), onSuccess: invalidate });
  const probe = useMutation({ mutationFn: () => api.adminProbeUserVault(user!.userId, selected!.workspaceId), onSuccess: (result) => {
    const row = asRecord(result);
    notifications.show({ color: bool(row, 'reachable', 'Reachable') ? 'teal' : 'yellow', message: string(row, 'error', 'Error') || t("Vault availability checked.") });
  } });
  if (!user) return null;
  return <Modal opened onClose={onClose} title={t("Personal Vault settings for {arg0}", { arg0: user.displayName })} size="lg" centered scrollAreaComponent={ScrollArea.Autosize}>
    <Stack>
      {query.isLoading && <Loader />}
      {query.isError && <ErrorAlert title={t("Failed to load Personal Vault")} error={query.error} />}
      {selected && <>
        <Select label={t("Agent access")} description={t("Does not change the user's existing file access. Existing file permissions remain an upper limit.")} value={agentMode} allowDeselect={false} data={[{ value: 'none', get label() { return t("No access"); } }, { value: 'readOnly', get label() { return t("Read only"); } }, { value: 'readWrite', get label() { return t("Read and write"); } }]} onChange={(value) => { if (value === 'none' || value === 'readOnly' || value === 'readWrite') setAgentMode(value); }} />
        <details><summary>{t("Advanced access rules")}</summary><Stack mt="sm">
          <Text size="sm">{t("Folder restrictions apply to file access as well as agents. Enter one vault-relative folder per line.")}</Text>
          <Textarea label={t("Allowed write folders")} value={allowed} onChange={(event) => setAllowed(event.currentTarget.value)} />
          <Textarea label={t("Denied folders")} value={denied} onChange={(event) => setDenied(event.currentTarget.value)} />
        </Stack></details>
        {save.isError && <ErrorAlert title={t("Failed to save access")} error={save.error} />}
        {save.isSuccess && <Text role="status">{t("Access rules saved.")}</Text>}
        <BackendAction><Button loading={save.isPending} onClick={() => save.mutate()}>{t("Save access rules")}</Button></BackendAction>
        <details><summary>{t("Preferences")}</summary><div style={{ marginTop: 12 }}><VaultPreferencesForm key={selected.workspaceId} profile={selected} save={async (body) => { await api.adminSaveVaultPreferences(user.userId, body); await invalidate(); }} /></div></details>
        <details><summary>{t("Diagnostics")}</summary><Stack mt="sm"><BackendAction><Button variant="light" loading={probe.isPending} onClick={() => probe.mutate()}>{t("Check vault availability")}</Button></BackendAction>{probe.isError && <ErrorAlert title={t("Availability check failed")} error={probe.error} />}</Stack></details>
      </>}
    </Stack>
  </Modal>;
}

function ManageChannelsModal({ user, users, telegram, emails, onClose }: { user: AdminUser | null; users: AdminUser[]; telegram: TelegramChannelRecord[]; emails: EmailAccountRecord[]; onClose(): void }) {
  useLocalization(); const queryClient = useQueryClient(); const update = useMutation({ mutationFn: ({ account, ownerUserId }: { account: EmailAccountRecord; ownerUserId: string | null }) => { const row = asRecord(account); return api.adminSaveEmailAccount(account.accountId, { displayName: account.displayName, enabled: account.enabled ?? true, imapHost: field(row, 'imapHost', 'ImapHost'), imapPort: field(row, 'imapPort', 'ImapPort'), imapUseSsl: field(row, 'imapUseSsl', 'ImapUseSsl'), imapUsername: field(row, 'imapUsername', 'ImapUsername'), imapPassword: null, smtpHost: field(row, 'smtpHost', 'SmtpHost'), smtpPort: field(row, 'smtpPort', 'SmtpPort'), smtpSecurity: field(row, 'smtpSecurity', 'SmtpSecurity'), smtpUsername: field(row, 'smtpUsername', 'SmtpUsername'), smtpPassword: null, fromAddress: account.fromAddress, ownerUserId, ownerUserIdSpecified: true }); }, onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'email-accounts'] }), onError: (error) => notifications.show({ color: 'red', message: errorOf(error).message }) }); if (!user) return null; const telegramRows = telegram.flatMap((channel) => rows(asRecord(channel).allowedUsers).filter((allowed) => string(asRecord(allowed), 'userId', 'UserId') === user.userId).map((allowed) => ({ channel, chatId: string(asRecord(allowed), 'chatId', 'ChatId') }))); const ownerOptions = [{ value: '__shared__', get label() { return t("Shared workspace channel"); } }, ...users.map((candidate) => ({ value: candidate.userId, label: t("{arg0} ({arg1})", { arg0: candidate.displayName, arg1: candidate.email }) }))]; return <Modal opened onClose={onClose} title={t("Manage channels for {arg0}", { arg0: user.displayName })} size="xl" centered><Stack><Text c="dimmed">{t("Review Telegram channel access and reassign email ownership from the user administration view.")}</Text><Card withBorder><Stack><Text fw={650}>{t("Telegram")}</Text>{!telegramRows.length ? <Text c="dimmed">{t("No Telegram channels assigned to this user.")}</Text> : <Table><Table.Thead><Table.Tr><Table.Th>{t("Channel")}</Table.Th><Table.Th>{t("Agent")}</Table.Th><Table.Th>{t("Chat ID")}</Table.Th></Table.Tr></Table.Thead><Table.Tbody>{telegramRows.map(({ channel, chatId }) => <Table.Tr key={`${channel.channelId}-${chatId}`}><Table.Td><Text fw={500}>{channel.displayName}</Text><Text size="xs" c="dimmed">{channel.channelId}</Text></Table.Td><Table.Td>{channel.assignedAgentDisplayName ?? t("Unassigned")}</Table.Td><Table.Td>{chatId}</Table.Td></Table.Tr>)}</Table.Tbody></Table>}</Stack></Card><Card withBorder><Stack><Text fw={650}>{t("E-Mail")}</Text>{!emails.length ? <Text c="dimmed">{t("No email accounts configured.")}</Text> : <Table><Table.Thead><Table.Tr><Table.Th>{t("Channel")}</Table.Th><Table.Th>{t("Owner")}</Table.Th></Table.Tr></Table.Thead><Table.Tbody>{emails.map((account) => <Table.Tr key={account.accountId}><Table.Td><Text fw={500}>{account.displayName}</Text><Text size="xs" c="dimmed">{account.accountId} · {account.fromAddress}</Text></Table.Td><Table.Td><Select searchable disabled={update.isPending} data={ownerOptions} value={account.ownerUserId || '__shared__'} onChange={(value) => update.mutate({ account, ownerUserId: value === '__shared__' ? null : value })} /></Table.Td></Table.Tr>)}</Table.Tbody></Table>}</Stack></Card></Stack></Modal>; }
