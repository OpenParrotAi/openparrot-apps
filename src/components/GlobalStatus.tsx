import { notificationText, computeAlertText } from '../localization/systemMessages';
import { enumLabel } from '../localization/translate';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from './BackendAction';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Alert, Badge, Drawer, Group, Indicator, NavLink, Paper, Stack, Text, ThemeIcon, Tooltip } from '@mantine/core';
import { IconActivity, IconBell, IconChecks, IconMessageQuestion, IconMessages, IconPlayerSkipForward, IconPlayerStop, IconX } from '@tabler/icons-react';
import { notifications as mantineNotifications } from '../lib/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type NativeNotificationClick } from '../lib/ipc';
import { queryKeys } from '../lib/query';
import { asList, asRecord, errorOf, idOf, type ComputeAlertEvent, type NotificationRecord, type UsageLimitStatus } from '../types';
import { usageState } from '../lib/usageFormatting';
import { useAgentQuestions } from '../lib/useAgentQuestions';
import { questionAskerFromPending, questionPromptFromPending } from '../lib/agentQuestions';
import { AgentQuestionForm } from './AgentQuestionForm';
import { notificationExecutionTarget, type NotificationExecutionTarget } from '../lib/notificationLinks';
import { useAppEnvironment } from '../lib/environment';
import { IconAction } from './IconAction';

export const isNotificationRead = (record: NotificationRecord) => Boolean(record.readAt) || record.isRead === true || record.read === true;

function removeNotification(data: unknown, notificationId: string) {
  if (Array.isArray(data)) return data.filter((item) => idOf(asRecord(item), 'notificationId', 'id') !== notificationId);
  const envelope = asRecord(data);
  const key = Array.isArray(envelope.notifications) ? 'notifications' : Array.isArray(envelope.items) ? 'items' : undefined;
  if (!key) return data;
  const records = (envelope[key] as unknown[]).filter((item) => idOf(asRecord(item), 'notificationId', 'id') !== notificationId);
  return { ...envelope, [key]: records, unreadCount: Math.max(0, Number(envelope.unreadCount ?? records.length + 1) - 1) };
}

function clearNotifications(data: unknown) {
  if (Array.isArray(data)) return [];
  const envelope = asRecord(data);
  if (Array.isArray(envelope.notifications)) return { ...envelope, notifications: [], unreadCount: 0 };
  if (Array.isArray(envelope.items)) return { ...envelope, items: [], unreadCount: 0 };
  return data;
}

const notificationRecords = (data: unknown) => asList<NotificationRecord>(data, 'notifications', 'Notifications', 'items', 'Items');

function replaceNotificationRecords(data: unknown, records: NotificationRecord[], unreadCount?: number) {
  if (Array.isArray(data)) return records;
  const envelope = asRecord(data);
  const key = ['notifications', 'Notifications', 'items', 'Items'].find((candidate) => Array.isArray(envelope[candidate])) ?? 'notifications';
  return { ...envelope, [key]: records, ...(unreadCount === undefined ? {} : { unreadCount }) };
}

function restoreNotification(current: unknown, previous: unknown, notificationId: string) {
  const previousRecords = notificationRecords(previous);
  const restored = previousRecords.find((record) => idOf(record, 'notificationId', 'id') === notificationId);
  if (!restored) return current;
  const currentRecords = notificationRecords(current);
  if (currentRecords.some((record) => idOf(record, 'notificationId', 'id') === notificationId)) return current;
  const insertionIndex = Math.max(0, previousRecords.findIndex((record) => idOf(record, 'notificationId', 'id') === notificationId));
  const records = [...currentRecords];
  records.splice(Math.min(insertionIndex, records.length), 0, restored);
  const currentUnread = Number(asRecord(current).unreadCount);
  return replaceNotificationRecords(current ?? previous, records, Number.isFinite(currentUnread) ? currentUnread + 1 : undefined);
}

function restoreAllNotifications(current: unknown, previous: unknown) {
  const currentRecords = notificationRecords(current);
  const currentIds = new Set(currentRecords.map((record) => idOf(record, 'notificationId', 'id')));
  const missing = notificationRecords(previous).filter((record) => !currentIds.has(idOf(record, 'notificationId', 'id')));
  if (!missing.length) return current;
  const currentUnread = Number(asRecord(current).unreadCount);
  return replaceNotificationRecords(
    current ?? previous,
    [...missing, ...currentRecords],
    Number.isFinite(currentUnread) ? currentUnread + missing.length : undefined,
  );
}

export function GlobalStatus({ onOpenAgent, isAdmin = false, onOpenOperation, onOpenCompute, noticeTarget, sidebar }: { onOpenAgent: (agentId?: string) => void; isAdmin?: boolean; onOpenOperation?: (target: NotificationExecutionTarget) => void; onOpenCompute?: () => void; noticeTarget?: HTMLDivElement | null; sidebar?: 'expanded' | 'collapsed' }) {
  useLocalization();
  const client = useQueryClient(); const [opened, setOpened] = useState(false);
  const { environment } = useAppEnvironment();
  const agentQuestions = useAgentQuestions({ automaticRefresh: true, feedLocked: opened });
  const notificationQuery = agentQuestions.notificationQuery;
  const usage = useQuery({ queryKey: queryKeys.usage, queryFn: api.usageLimit, refetchInterval: 45_000 });
  const computeAlertsQuery = useQuery({ queryKey: ['admin', 'compute', 'alerts'], queryFn: () => api.adminListComputeAlerts(false, 100), refetchInterval: 45_000, enabled: isAdmin });
  const computeAlerts = useMemo(() => (computeAlertsQuery.data?.items ?? []) as ComputeAlertEvent[], [computeAlertsQuery.data?.items]);
  const allRecords = asList<NotificationRecord>(notificationQuery.data, 'notifications', 'Notifications', 'items', 'Items');
  const records = allRecords.filter((record) => !isNotificationRead(record));
  const pending = agentQuestions.pending;
  const seenNativeIds = useRef(new Set<string>());
  const hasNativeBaseline = useRef(false);
  const seenComputeNativeIds = useRef(new Set<string>());
  const hasComputeNativeBaseline = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    const refreshActiveFeeds = () => {
      if (document.visibilityState === 'hidden') return;
      void client.invalidateQueries({ queryKey: queryKeys.questions });
      void client.invalidateQueries({ queryKey: queryKeys.notifications });
      void client.invalidateQueries({ queryKey: queryKeys.usage });
    };
    const visibilityChanged = () => {
      if (document.visibilityState === 'visible') refreshActiveFeeds();
    };
    document.addEventListener('visibilitychange', visibilityChanged);
    window.addEventListener('focus', refreshActiveFeeds);

    let disposed = false;
    let unlistenResume: (() => void) | undefined;
    let unlistenNotificationClick: (() => void) | undefined;
    let unregisterNotificationAction: (() => Promise<void>) | undefined;
    if ('__TAURI_INTERNALS__' in window) {
      void import('@tauri-apps/api/event')
        .then(async ({ listen }) => Promise.all([
          listen('tauri://resumed', refreshActiveFeeds),
          listen<NativeNotificationClick>('native-notification-click', (event) => {
            if (event.payload.notificationId.startsWith('monitoring:') && onOpenCompute) onOpenCompute();
            else if (event.payload.notificationId) setOpened(true);
          }),
        ]))
        .then(([resumeCleanup, notificationCleanup]) => {
          if (disposed) {
            resumeCleanup();
            notificationCleanup();
          } else {
            unlistenResume = resumeCleanup;
            unlistenNotificationClick = notificationCleanup;
          }
        })
        .catch(() => undefined);
      void import('@tauri-apps/plugin-notification')
        .then(async (native) => {
          if (!await native.isPermissionGranted() && !disposed) await native.requestPermission();
          if (disposed || environment?.surface !== 'mobile') return undefined;
          return native.onAction(() => setOpened(true));
        })
        .then((listener) => {
          if (!listener) return;
          if (disposed) void listener.unregister();
          else unregisterNotificationAction = () => listener.unregister();
        })
        .catch(() => undefined);
    }

    return () => {
      disposed = true;
      unlistenResume?.();
      unlistenNotificationClick?.();
      void unregisterNotificationAction?.();
      document.removeEventListener('visibilitychange', visibilityChanged);
      window.removeEventListener('focus', refreshActiveFeeds);
    };
  }, [client, environment?.surface, onOpenCompute]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!notificationQuery.isSuccess) return;
    const validRecords = allRecords.filter((record) => Boolean(idOf(record, 'notificationId', 'id')));
    if (!hasNativeBaseline.current) {
      for (const record of validRecords) seenNativeIds.current.add(idOf(record, 'notificationId', 'id')!);
      hasNativeBaseline.current = true;
      return;
    }

    const newlyUnread = validRecords.filter((record) => {
      const id = idOf(record, 'notificationId', 'id')!;
      if (seenNativeIds.current.has(id)) return false;
      seenNativeIds.current.add(id);
      return !isNotificationRead(record);
    });
    if (!newlyUnread.length || !('__TAURI_INTERNALS__' in window)) return;

    void import('@tauri-apps/plugin-notification').then(async (native) => {
      if (!await native.isPermissionGranted() || !mounted.current) return;
      for (const record of newlyUnread) {
        const notificationId = idOf(record, 'notificationId', 'id')!;
        try {
          await api.showNativeNotification({
            notificationId,
            title: notificationText(record).title,
            body: notificationText(record).message,
          });
        } catch {
          seenNativeIds.current.delete(notificationId);
        }
        if (!mounted.current) return;
      }
    }).catch(() => undefined);
  }, [allRecords, notificationQuery.isSuccess]);
  useEffect(() => {
    if (!computeAlertsQuery.isSuccess) return;
    if (!hasComputeNativeBaseline.current) {
      for (const alert of computeAlerts) seenComputeNativeIds.current.add(alert.eventId);
      hasComputeNativeBaseline.current = true;
      return;
    }
    const transitions = computeAlerts.filter((alert) => {
      if (seenComputeNativeIds.current.has(alert.eventId)) return false;
      seenComputeNativeIds.current.add(alert.eventId);
      return alert.severity === 'Warning' || alert.severity === 'Critical';
    });
    if (!transitions.length || !('__TAURI_INTERNALS__' in window)) return;
    void import('@tauri-apps/plugin-notification').then(async (native) => {
      if (!await native.isPermissionGranted() || !mounted.current) return;
      for (const alert of transitions) {
        const notificationId = `monitoring:${alert.eventId}`;
        try { await api.showNativeNotification({ notificationId, title: computeAlertText(alert).title, body: computeAlertText(alert).message }); }
        catch { seenComputeNativeIds.current.delete(alert.eventId); }
      }
    }).catch(() => undefined);
  }, [computeAlerts, computeAlertsQuery.isSuccess]);
  const unreadEnvelope = asRecord(notificationQuery.data);
  const unreadFromServer = Number(unreadEnvelope.unreadCount);
  const notificationUnread = Number.isFinite(unreadFromServer) ? unreadFromServer : records.length;
  const unread = notificationUnread + (computeAlertsQuery.data?.unacknowledgedCount ?? 0);
  const acknowledgeCompute = useMutation({ mutationFn: (id: string) => api.adminAcknowledgeComputeAlert(id), onSuccess: () => client.invalidateQueries({ queryKey: ['admin', 'compute', 'alerts'] }), onError: (error) => mantineNotifications.show({ color: 'red', message: errorOf(error).message }) });
  const markRead = useMutation({
    mutationFn: (id: string) => api.markNotificationRead(id),
    onMutate: async (id: string) => {
      await client.cancelQueries({ queryKey: queryKeys.notifications });
      const previous = client.getQueryData(queryKeys.notifications);
      client.setQueryData(queryKeys.notifications, (current: unknown) => removeNotification(current, id));
      return { previous };
    },
    onError: (error, _id, context) => {
      if (context?.previous !== undefined) client.setQueryData(queryKeys.notifications, (current: unknown) => restoreNotification(current, context.previous, _id));
      mantineNotifications.show({ color: 'red', get title() { return t("Notification not dismissed"); }, message: errorOf(error).message });
    },
    onSuccess: async (_result, id) => {
      await client.cancelQueries({ queryKey: queryKeys.notifications });
      client.setQueryData(queryKeys.notifications, (current: unknown) => removeNotification(current, id));
    },
  });
  const markAllRead = useMutation({
    mutationFn: () => api.markAllNotificationsRead(),
    onMutate: async () => {
      await client.cancelQueries({ queryKey: queryKeys.notifications });
      const previous = client.getQueryData(queryKeys.notifications);
      client.setQueryData(queryKeys.notifications, clearNotifications);
      return { previous };
    },
    onError: (error, _variables, context) => {
      if (context?.previous !== undefined) client.setQueryData(queryKeys.notifications, (current: unknown) => restoreAllNotifications(current, context.previous));
      mantineNotifications.show({ color: 'red', get title() { return t("Notifications not updated"); }, message: errorOf(error).message });
    },
    onSuccess: async () => {
      await client.cancelQueries({ queryKey: queryKeys.notifications });
      client.setQueryData(queryKeys.notifications, clearNotifications);
    },
  });
  const openActivity = () => {
    if (opened) return;
    // Let the first feed load populate an empty cache; only refreshes can replace an
    // existing form while the drawer is opening.
    if (client.getQueryData(queryKeys.questions) !== undefined) void client.cancelQueries({ queryKey: queryKeys.questions });
    if (client.getQueryData(queryKeys.notifications) !== undefined) void client.cancelQueries({ queryKey: queryKeys.notifications });
    setOpened(true);
    if ('__TAURI_INTERNALS__' in window) {
      void import('@tauri-apps/plugin-notification').then(async (native) => {
        if (!await native.isPermissionGranted()) await native.requestPermission();
      }).catch(() => undefined);
    }
  };
  const closeActivity = () => {
    if (!opened) return;
    setOpened(false);
  };
  const usageValue = (usage.data ?? {}) as UsageLimitStatus;
  const mobileSurface = environment?.surface === 'mobile';
  const notices = <>
    {(usageValue.blocked || usageValue.isBlocked || String(usageValue.state).toLowerCase() === 'blocked' || usageState(usageValue) === 'Exceeded') && <Alert className={noticeTarget === undefined ? 'app-top-notice global-usage-notice' : undefined} color="orange" title={t("Usage limit reached")}>{t('Agent work is paused until the usage limit resets or an administrator resets it.')}</Alert>}
    {pending.length > 0 && <Paper p="sm" className="global-question-banner"><Group wrap="nowrap"><ThemeIcon color="orange" variant="light"><IconMessageQuestion/></ThemeIcon><div style={{flex:1}}><Text fw={700}>{pending.length === 1 ? t("{arg0} is waiting for your input", { arg0: questionAskerFromPending(pending[0]!).displayName }) : t("{arg0} agents are waiting for your input", { arg0: pending.length })}</Text><Text size="sm" c="dimmed">{t("The run is paused until you answer, skip, or stop it.")}</Text></div><IconAction label={t("Review pending questions")} size="sm" color="orange" variant="light" onClick={openActivity}><IconMessageQuestion size={16}/></IconAction></Group></Paper>}
  </>;
  return <>
    {sidebar ? (
      <Tooltip label={t("Notifications")} position="right" disabled={sidebar !== 'collapsed'}>
        <NavLink
          component="button"
          type="button"
          className="shell-footer-link"
          label={t("Notifications")}
          aria-label={t("Open notifications")}
          leftSection={<Indicator label={unread} size={17} disabled={!unread} offset={2}><span className="shell-footer-icon"><IconBell size={22} /></span></Indicator>}
          onClick={openActivity}
        />
      </Tooltip>
    ) : (
      <Indicator label={unread} size={17} disabled={!unread}><IconAction label={t("Open notifications")} variant="subtle" color="gray" size="lg" onClick={openActivity}><IconBell/></IconAction></Indicator>
    )}
    {noticeTarget === undefined ? notices : noticeTarget && createPortal(notices, noticeTarget)}
    <Drawer
      opened={opened}
      onClose={closeActivity}
      closeButtonProps={{ 'aria-label': t("Close activity") }}
      position="right"
      size="md"
      title={<Text fw={700} fz="lg">{t("Activity")}</Text>}
      classNames={mobileSurface ? {
        overlay: 'mobile-activity-drawer__overlay',
        inner: 'mobile-activity-drawer__inner',
        content: 'mobile-activity-drawer',
        header: 'mobile-activity-drawer__header',
        body: 'mobile-activity-drawer__body',
      } : undefined}
    >
      <Stack>
        {pending.map((question) => {
          const id = idOf(question, 'questionId', 'QuestionId', 'id') ?? '';
          const prompt = questionPromptFromPending(question);
          const asker = questionAskerFromPending(question);
          const ownerAgentId = String(question.ownerAgentId ?? question.OwnerAgentId ?? question.agentId ?? question.AgentId ?? '');
          return <Paper key={id} className="glass-panel" p="md"><Stack gap="sm"><Badge color="orange" variant="light">{t("Question from")} {asker.displayName}</Badge>
            {prompt ? <><AgentQuestionForm prompt={prompt} isSubmitting={agentQuestions.isBusy(prompt.questionId)} onSubmit={(submission) => agentQuestions.answer.mutate(submission)} /><Group gap="xs"><BackendAction><IconAction label={t("Skip question")} size="sm" variant="subtle" color="gray" disabled={agentQuestions.isBusy(prompt.questionId)} onClick={() => { if (confirm(t("Skip this question? The agent will continue using its own assumptions."))) agentQuestions.skip.mutate({ questionId: prompt.questionId, runId: prompt.runId }); }}><IconPlayerSkipForward size={14}/></IconAction></BackendAction><BackendAction><IconAction label={t("Stop run")} size="sm" variant="subtle" color="red" disabled={agentQuestions.isBusy(prompt.questionId)} onClick={() => { if (confirm(t("Stop this run? This cannot be undone."))) agentQuestions.stop.mutate({ questionId: prompt.questionId, runId: prompt.runId }); }}><IconPlayerStop size={14}/></IconAction></BackendAction></Group></> : <Text c="dimmed">{t("This question could not be displayed. Refresh the activity feed or open its chat.")}</Text>}
            <IconAction label={t("Open chat")} size="sm" variant="subtle" ml="auto" onClick={()=>{onOpenAgent(ownerAgentId);closeActivity()}}><IconMessages size={16}/></IconAction>
          </Stack></Paper>;
        })}
        {isAdmin && <><Group justify="space-between"><Text fw={650}>{t("Monitoring alerts")}</Text>{computeAlertsQuery.data?.unacknowledgedCount ? <Badge color="red">{computeAlertsQuery.data.unacknowledgedCount}  {t("new")}</Badge> : null}</Group>
          {computeAlerts.map((alert) => <Paper key={alert.eventId} p="md" withBorder><Group wrap="nowrap" align="flex-start"><div style={{ flex: 1 }}><Badge color={alert.severity === 'Critical' ? 'red' : alert.severity === 'Warning' ? 'orange' : 'green'}>{enumLabel(alert.severity)}</Badge><Text fw={650} mt="xs">{computeAlertText(alert).title}</Text><Text size="sm" c="dimmed">{computeAlertText(alert).message}</Text><IconAction mt="sm" label={t("Open Monitoring")} size="sm" variant="light" onClick={() => { onOpenCompute?.(); closeActivity(); }}><IconActivity size={15}/></IconAction></div>{!alert.acknowledgedAt && <BackendAction><IconAction label={t("Acknowledge {arg0}", { arg0: alert.title })} variant="subtle" loading={acknowledgeCompute.isPending && acknowledgeCompute.variables === alert.eventId} onClick={() => acknowledgeCompute.mutate(alert.eventId)}><IconX size={16}/></IconAction></BackendAction>}</Group></Paper>)}
          {!computeAlerts.length && <Text c="dimmed">{t("No monitoring alerts in the retained window.")}</Text>}</>}
        <Group justify="space-between"><Text fw={650}>{t("Notifications")}</Text>{notificationUnread > 0 && <BackendAction><IconAction label={t("Mark all notifications as read")} size="sm" variant="subtle" loading={markAllRead.isPending} disabled={markRead.isPending} onClick={() => markAllRead.mutate()}><IconChecks size={16}/></IconAction></BackendAction>}</Group>
        {records.length === 0 && <Text c="dimmed">{t("You’re all caught up.")}</Text>}
        {records.map((record) => { const id=idOf(record,'notificationId','id') ?? ''; const title=notificationText(record).title; const executionTarget=notificationExecutionTarget(record); return <Paper key={id} p="md" withBorder><Group wrap="nowrap" align="flex-start"><div style={{flex:1}}><Text fw={650}>{title}</Text><Text size="sm" c="dimmed">{notificationText(record).message}</Text>{isAdmin && executionTarget && onOpenOperation && <IconAction mt="sm" label={t("Open run")} size="sm" variant="light" onClick={() => { onOpenOperation(executionTarget); closeActivity(); }}><IconActivity size={15}/></IconAction>}</div><BackendAction><IconAction label={t("Dismiss {arg0}", { arg0: title })} variant="subtle" loading={markRead.isPending && markRead.variables === id} disabled={markAllRead.isPending || (markRead.isPending && markRead.variables !== id)} onClick={() => markRead.mutate(id)}><IconX size={16}/></IconAction></BackendAction></Group></Paper>; })}
      </Stack>
    </Drawer>
  </>;
}
