import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { notifications as mantineNotifications, Notifications } from '@mantine/notifications';
import { focusManager, onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GlobalStatus } from '../components/GlobalStatus';
import { createMockApi, desktopPreviewMockApi } from '../lib/mockApi';
import { installApi, tauriApi, type OpenParrotApi } from '../lib/ipc';
import { theme } from '../theme';
import { AppEnvironmentProvider, desktopPreviewEnvironment } from '../lib/environment';
import { getLocalization, setLocalization } from '../localization/store';

const nativeNotification = vi.hoisted(() => ({
  isPermissionGranted: vi.fn(async () => true),
  requestPermission: vi.fn(async () => 'granted'),
  onAction: vi.fn(async (handler: () => void) => { void handler; return { unregister: async () => undefined }; }),
}));
const nativeEvents = vi.hoisted(() => ({ listen: vi.fn() }));

vi.mock('@tauri-apps/plugin-notification', () => nativeNotification);
vi.mock('@tauri-apps/api/event', () => nativeEvents);

function renderStatus(overrides: Partial<OpenParrotApi> = {}, props: { isAdmin?: boolean; onOpenAgent?: (agentId?: string) => void; onOpenCompute?: () => void; onOpenOperation?: (target: { agentId?: string; runId?: string; planId?: string }) => void } = {}, withEnvironmentProvider = false) {
  installApi(createMockApi({
    listNotifications: async () => ({ notifications: [], unreadCount: 0 }),
    listPendingQuestions: async () => ({ questions: [] }),
    usageLimit: async () => ({ state: 'Available' }),
    ...overrides,
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const status = <GlobalStatus onOpenAgent={() => undefined} {...props} />;
  const view = render(
    <MantineProvider theme={theme} defaultColorScheme="dark">
      <Notifications />
      <QueryClientProvider client={client}>
        {withEnvironmentProvider ? <AppEnvironmentProvider>{status}</AppEnvironmentProvider> : status}
      </QueryClientProvider>
    </MantineProvider>,
  );
  return { ...view, client };
}

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  mantineNotifications.clean();
  vi.restoreAllMocks();
  nativeNotification.isPermissionGranted.mockReset().mockResolvedValue(true);
  nativeNotification.requestPermission.mockReset().mockResolvedValue('granted');
  nativeNotification.onAction.mockReset().mockImplementation(async (handler: () => void) => { void handler; return { unregister: async () => undefined }; });
  nativeEvents.listen.mockReset();
  delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  installApi(tauriApi);
  setLocalization({ ...getLocalization(), language: 'en' });
});

describe('GlobalStatus notifications', () => {
  it.each(['en', 'de'] as const)('opens Monitoring from monitoring alerts (%s)', async (language) => {
    setLocalization({ ...getLocalization(), language });
    const onOpenCompute = vi.fn();
    renderStatus({ adminListComputeAlerts: desktopPreviewMockApi.adminListComputeAlerts }, { isAdmin: true, onOpenCompute });
    fireEvent.click(screen.getByRole('button', { name: language === 'en' ? 'Open notifications' : 'Benachrichtigungen öffnen' }));
    expect(await screen.findByText(language === 'en' ? 'Monitoring alerts' : 'Monitoring-Warnungen')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: language === 'en' ? 'Open Monitoring' : 'Monitoring öffnen' }));
    expect(onOpenCompute).toHaveBeenCalledOnce();
  });

  it('silently baselines activity, notifies a new record once, and opens Activity on click', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    let clickHandler: ((event: { payload: { notificationId: string } }) => void) | undefined;
    const unlisten = vi.fn();
    nativeEvents.listen.mockImplementation(async (eventName, handler) => {
      if (eventName === 'native-notification-click') clickHandler = handler;
      return unlisten;
    });
    let records = [{ notificationId: 'notice-1', title: 'Existing activity', message: 'Already unread.', readAt: null }];
    const listNotifications = vi.fn(async () => ({ notifications: records, unreadCount: records.length }));
    const showNativeNotification = vi.fn(async () => undefined);
    const view = renderStatus({ listNotifications, showNativeNotification });

    await waitFor(() => expect(listNotifications).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument());
    expect(showNativeNotification).not.toHaveBeenCalled();

    records = [
      { notificationId: 'notice-2', title: 'New activity', message: 'A task just completed.', readAt: null },
      ...records,
    ];
    await act(async () => { await view.client.invalidateQueries({ queryKey: ['notifications'] }); });
    await waitFor(() => expect(showNativeNotification).toHaveBeenCalledWith({
      notificationId: 'notice-2',
      title: 'New activity',
      body: 'A task just completed.',
    }));
    await act(async () => { await view.client.invalidateQueries({ queryKey: ['notifications'] }); });
    expect(showNativeNotification).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(nativeEvents.listen.mock.calls.map(([eventName]) => eventName)).toEqual([
      'tauri://resumed',
      'native-notification-click',
    ]));
    expect(nativeEvents.listen).toHaveBeenCalledWith('tauri://resumed', expect.any(Function));
    expect(nativeEvents.listen).toHaveBeenCalledWith('native-notification-click', expect.any(Function));

    act(() => clickHandler?.({ payload: { notificationId: 'notice-2' } }));
    expect(await screen.findByText('New activity')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close activity' })).toBeInTheDocument();

    view.unmount();
    await waitFor(() => expect(unlisten).toHaveBeenCalledTimes(2));
  });

  it('refreshes immediately on native resume and opens Activity for a mobile notification tap', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    let resumeHandler: (() => void) | undefined;
    let actionHandler: (() => void) | undefined;
    nativeEvents.listen.mockImplementation(async (eventName, handler) => {
      if (eventName === 'tauri://resumed') resumeHandler = handler;
      return () => undefined;
    });
    nativeNotification.onAction.mockImplementation(async (handler) => {
      actionHandler = handler;
      return { unregister: async () => undefined };
    });
    const listNotifications = vi.fn(async () => ({
      notifications: [{ notificationId: 'notice-1', title: 'Mobile activity', readAt: null }],
      unreadCount: 1,
    }));
    renderStatus({
      listNotifications,
      appEnvironment: async () => ({
        ...desktopPreviewEnvironment,
        surface: 'mobile',
        os: 'android',
        capabilities: { ...desktopPreviewEnvironment.capabilities, admin: false, windowState: false },
      }),
    }, {}, true);

    await waitFor(() => expect(listNotifications).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(nativeNotification.onAction).toHaveBeenCalledOnce());
    act(() => resumeHandler?.());
    await waitFor(() => expect(listNotifications).toHaveBeenCalledTimes(2));

    act(() => actionHandler?.());
    expect(await screen.findByText('Mobile activity')).toBeInTheDocument();
    const activity = screen.getByRole('dialog', { name: 'Activity' });
    expect(activity).toHaveClass('mobile-activity-drawer');
    expect(activity.parentElement).toHaveClass('mobile-activity-drawer__inner');
  });

  it('requests native permission after mount and does not replay activity when denied', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    nativeNotification.isPermissionGranted.mockResolvedValue(false);
    nativeNotification.requestPermission.mockResolvedValue('denied');
    let records: Array<{ notificationId: string; title: string; message: string; readAt: null }> = [];
    const listNotifications = vi.fn(async () => ({ notifications: records, unreadCount: records.length }));
    const showNativeNotification = vi.fn(async () => undefined);
    const { client } = renderStatus({ listNotifications, showNativeNotification });

    await waitFor(() => expect(nativeNotification.requestPermission).toHaveBeenCalledOnce());
    await waitFor(() => expect(listNotifications).toHaveBeenCalledTimes(1));
    records = [{ notificationId: 'notice-1', title: 'New activity', message: 'Still visible in-app.', readAt: null }];
    await act(async () => { await client.invalidateQueries({ queryKey: ['notifications'] }); });

    expect(showNativeNotification).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
    expect(await screen.findByText('Still visible in-app.')).toBeInTheDocument();
  });

  it('uses the activity record as the only native path for pending questions', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    let records: Array<Record<string, unknown>> = [{ notificationId: 'notice-baseline', title: 'Existing activity', message: 'Baseline.', readAt: null }];
    let questions: Array<Record<string, unknown>> = [];
    const listNotifications = vi.fn(async () => ({ notifications: records, unreadCount: records.length }));
    const listPendingQuestions = vi.fn(async () => ({ questions }));
    const showNativeNotification = vi.fn(async () => undefined);
    const { client } = renderStatus({ listNotifications, listPendingQuestions, showNativeNotification });
    await waitFor(() => expect(listNotifications).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument());

    records = [
      { notificationId: 'user-question-q-1', source: 'user_question', title: 'Question from Researcher', message: 'Continue?', readAt: null },
      ...records,
    ];
    questions = [{ questionId: 'q-1', runId: 'run-1', agentId: 'researcher', questions: [{ header: 'Confirm', question: 'Continue?', type: 'open' }] }];
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['notifications'] });
      await client.invalidateQueries({ queryKey: ['questions'] });
    });

    await waitFor(() => expect(showNativeNotification).toHaveBeenCalledTimes(1));
    expect(showNativeNotification).toHaveBeenCalledWith({ notificationId: 'user-question-q-1', title: 'Question from Researcher', body: 'Continue?' });
  });

  it('freezes activity polling and preserves every question draft until close', async () => {
    let questions = [{ questionId: 'question-1', runId: 'run-1', agentId: 'agent-1', questions: [
      { header: 'Speed', question: 'How fast?', type: 'single', options: [{ label: 'Quick' }] },
      { header: 'Food', question: 'What kinds?', type: 'multiple', options: [{ label: 'Pasta' }], allowCustom: true },
      { header: 'Notes', question: 'Anything else?', type: 'open' },
    ] }];
    let records = [{ notificationId: 'notice-1', title: 'Current notice', readAt: null }];
    const listPendingQuestions = vi.fn(async () => ({ questions }));
    const listNotifications = vi.fn(async () => ({ notifications: records, unreadCount: records.length }));
    const { client } = renderStatus({ listPendingQuestions, listNotifications });

    await waitFor(() => {
      expect(listPendingQuestions).toHaveBeenCalledTimes(1);
      expect(listNotifications).toHaveBeenCalledTimes(1);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
    await screen.findByText('How fast?');
    fireEvent.click(screen.getByLabelText('Quick'));
    fireEvent.click(screen.getByLabelText('Pasta'));
    fireEvent.change(screen.getByLabelText('Custom answer for Food'), { target: { value: 'Salad' } });
    fireEvent.click(screen.getByRole('tab', { name: '3/3' }));
    fireEvent.change(screen.getByLabelText('Anything else?'), { target: { value: 'No allergies' } });

    questions = [{ questionId: 'question-2', runId: 'run-2', agentId: 'agent-1', questions: [
      { header: 'Fresh', question: 'Fresh question?', type: 'open' },
    ] }];
    records = [{ notificationId: 'notice-2', title: 'Fresh notice', readAt: null }];
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['questions'] });
      await client.invalidateQueries({ queryKey: ['notifications'] });
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
    });
    vi.useFakeTimers();
    await act(async () => { await vi.advanceTimersByTimeAsync(90_000); });
    vi.useRealTimers();

    expect(listPendingQuestions).toHaveBeenCalledTimes(1);
    expect(listNotifications).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('tab', { name: '1/3' }));
    expect(screen.getByLabelText('Quick')).toBeChecked();
    fireEvent.click(screen.getByRole('tab', { name: '2/3' }));
    expect(screen.getByLabelText('Pasta')).toBeChecked();
    expect(screen.getByLabelText('Custom answer for Food')).toHaveValue('Salad');
    fireEvent.click(screen.getByRole('tab', { name: '3/3' }));
    expect(screen.getByLabelText('Anything else?')).toHaveValue('No allergies');
    expect(screen.queryByText('Fresh question?')).not.toBeInTheDocument();
    expect(screen.queryByText('Fresh notice')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close activity' }));
    await waitFor(() => {
      expect(listPendingQuestions).toHaveBeenCalledTimes(2);
      expect(listNotifications).toHaveBeenCalledTimes(2);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
    expect(await screen.findByText('Fresh question?')).toBeInTheDocument();
    expect(screen.getByText('Fresh notice')).toBeInTheDocument();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByRole('button', { name: 'Close activity' }));
    await waitFor(() => {
      expect(listPendingQuestions).toHaveBeenCalledTimes(3);
      expect(listNotifications).toHaveBeenCalledTimes(3);
    });
    focusManager.setFocused(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(45_000); });
    expect(listPendingQuestions).toHaveBeenCalledTimes(3);
    expect(listNotifications).toHaveBeenCalledTimes(3);
  });

  it('keeps a failed answer mounted with its complete draft', async () => {
    let rejectAnswer: ((reason?: unknown) => void) | undefined;
    const answerQuestion = vi.fn(() => new Promise<unknown>((_resolve, reject) => { rejectAnswer = reject; }));
    renderStatus({
      listPendingQuestions: async () => ({ questions: [{ questionId: 'question-1', runId: 'run-1', agentId: 'agent-1', questions: [
        { header: 'Choice', question: 'Choose one', type: 'single', options: [{ label: 'One' }] },
        { header: 'Notes', question: 'Explain', type: 'open' },
      ] }] }),
      answerQuestion,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
    await screen.findByText('Choose one');
    fireEvent.click(screen.getByLabelText('One'));
    fireEvent.change(screen.getByLabelText('Explain'), { target: { value: 'Keep this draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }));
    expect(screen.getByText('Explain')).toBeInTheDocument();
    await waitFor(() => expect(answerQuestion).toHaveBeenCalledTimes(1));
    await act(async () => { rejectAnswer?.(new Error('Service unavailable')); });

    expect(await screen.findByText('Answer not submitted')).toBeInTheDocument();
    expect(screen.getByLabelText('Explain')).toHaveValue('Keep this draft');
    fireEvent.click(screen.getByRole('tab', { name: '1/2' }));
    expect(screen.getByLabelText('One')).toBeChecked();
  });

  it.each(['answer', 'skip', 'stop'] as const)('resolves only the targeted question and matching notification for %s', async (action) => {
    const answerQuestion = vi.fn(async () => ({}));
    const skipQuestion = vi.fn(async () => ({}));
    const stopQuestion = vi.fn(async () => ({}));
    const firstPrompt = { questionId: 'question-1', runId: 'run-1', questions: [{ header: 'First', question: 'Resolve first?', type: 'single', options: [{ label: 'Yes' }] }] };
    const listPendingQuestions = vi.fn(async () => ({ questions: [
      { ...firstPrompt, agentId: 'agent-1' },
      { questionId: 'question-2', runId: 'run-2', agentId: 'agent-1', questions: [{ header: 'Second', question: 'Preserve second?', type: 'open' }] },
    ] }));
    const listNotifications = vi.fn(async () => ({ notifications: [
      { notificationId: 'question-notice', title: 'Input needed', source: 'user_question', runId: 'run-1', metadataJson: JSON.stringify(firstPrompt), readAt: null },
      { notificationId: 'other-notice', title: 'Keep this notice', readAt: null },
    ], unreadCount: 2 }));
    renderStatus({ listPendingQuestions, listNotifications, answerQuestion, skipQuestion, stopQuestion });
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
    await screen.findByText('Resolve first?');
    fireEvent.change(screen.getByLabelText('Preserve second?'), { target: { value: 'Still editing' } });
    if (action === 'answer') {
      fireEvent.click(screen.getByLabelText('Yes'));
      fireEvent.click(screen.getAllByRole('button', { name: 'Submit Answer' })[0]!);
      await waitFor(() => expect(answerQuestion).toHaveBeenCalledTimes(1));
    } else if (action === 'skip') {
      fireEvent.click(screen.getAllByRole('button', { name: 'Skip question' })[0]!);
      await waitFor(() => expect(skipQuestion).toHaveBeenCalledTimes(1));
    } else {
      fireEvent.click(screen.getAllByRole('button', { name: 'Stop run' })[0]!);
      await waitFor(() => expect(stopQuestion).toHaveBeenCalledTimes(1));
    }

    await waitFor(() => expect(screen.queryByText('Resolve first?')).not.toBeInTheDocument());
    expect(screen.queryByText('Input needed')).not.toBeInTheDocument();
    expect(screen.getByText('Keep this notice')).toBeInTheDocument();
    expect(screen.getByLabelText('Preserve second?')).toHaveValue('Still editing');
    expect(listPendingQuestions).toHaveBeenCalledTimes(1);
    expect(listNotifications).toHaveBeenCalledTimes(1);
  });

  it('dismisses one notification optimistically and keeps it hidden after refresh', async () => {
    let records = [{ notificationId: 'notice-1', title: 'Completed', message: 'The task finished.', readAt: null }];
    const markNotificationRead = vi.fn(async () => { records = []; return {}; });
    const listNotifications = vi.fn(async () => ({ notifications: records, unreadCount: records.length }));
    renderStatus({
      listNotifications,
      markNotificationRead,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
    expect(await screen.findByText('Completed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Completed' }));

    await waitFor(() => expect(screen.queryByText('Completed')).not.toBeInTheDocument());
    await waitFor(() => expect(markNotificationRead).toHaveBeenCalledWith('notice-1'));
    await waitFor(() => expect(screen.getByText('You’re all caught up.')).toBeInTheDocument());
    expect(listNotifications).toHaveBeenCalledTimes(1);
  });

  it('marks every notification read and clears the activity list', async () => {
    let records = [
      { notificationId: 'notice-1', title: 'First', readAt: null },
      { notificationId: 'notice-2', title: 'Second', readAt: null },
    ];
    const markAllNotificationsRead = vi.fn(async () => { records = []; return { updatedCount: 2 }; });
    const listNotifications = vi.fn(async () => ({ notifications: records, unreadCount: records.length }));
    renderStatus({
      listNotifications,
      markAllNotificationsRead,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
    await screen.findByText('First');
    fireEvent.click(screen.getByRole('button', { name: 'Mark all notifications as read' }));

    await waitFor(() => expect(screen.queryByText('First')).not.toBeInTheDocument());
    expect(screen.queryByText('Second')).not.toBeInTheDocument();
    await waitFor(() => expect(markAllNotificationsRead).toHaveBeenCalledTimes(1));
    expect(screen.getByText('You’re all caught up.')).toBeInTheDocument();
    expect(listNotifications).toHaveBeenCalledTimes(1);
  });

  it('recognizes readAt and rolls an optimistic dismissal back on failure', async () => {
    const markNotificationRead = vi.fn(async () => { throw new Error('Service unavailable'); });
    renderStatus({
      listNotifications: async () => ({ notifications: [
        { notificationId: 'read', title: 'Already read', readAt: '2026-08-08T10:00:00Z' },
        { notificationId: 'legacy-is-read', title: 'Legacy isRead', isRead: true },
        { notificationId: 'legacy-read', title: 'Legacy read', isRead: false, read: true },
        { notificationId: 'unread', title: 'Still unread', readAt: null },
      ], unreadCount: 1 }),
      markNotificationRead,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
    expect(await screen.findByText('Still unread')).toBeInTheDocument();
    expect(screen.queryByText('Already read')).not.toBeInTheDocument();
    expect(screen.queryByText('Legacy isRead')).not.toBeInTheDocument();
    expect(screen.queryByText('Legacy read')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Still unread' }));

    await waitFor(() => expect(screen.getByText('Still unread')).toBeInTheDocument());
    expect(await screen.findByText('Notification not dismissed')).toBeInTheDocument();
    expect(screen.getByText('Something went wrong. Please try again.')).toBeInTheDocument();
  });

  it('disables the remaining read controls while a dismissal is pending', async () => {
    let finishDismissal: (() => void) | undefined;
    const markNotificationRead = vi.fn(() => new Promise<unknown>((resolve) => {
      finishDismissal = () => resolve({});
    }));
    renderStatus({
      listNotifications: async () => ({ notifications: [
        { notificationId: 'first', title: 'First', readAt: null },
        { notificationId: 'second', title: 'Second', readAt: null },
      ], unreadCount: 2 }),
      markNotificationRead,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
    await screen.findByText('First');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss First' }));

    await waitFor(() => expect(screen.queryByText('First')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Dismiss Second' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Mark all notifications as read' })).toBeDisabled();
    finishDismissal?.();
    await waitFor(() => expect(markNotificationRead).toHaveBeenCalledWith('first'));
  });

  it('shows structured run links to admins without marking the notification read', async () => {
    const onOpenOperation = vi.fn();
    const markNotificationRead = vi.fn(async () => ({}));
    renderStatus({
      listNotifications: async () => ({ notifications: [{ notificationId: 'failed', title: 'Task failed', severity: 'error', agentId: 'agent-1', runId: 'run-1', readAt: null }], unreadCount: 1 }),
      markNotificationRead,
    }, { isAdmin: true, onOpenOperation });
    fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open run' }));
    expect(onOpenOperation).toHaveBeenCalledWith({ agentId: 'agent-1', runId: 'run-1', planId: undefined });
    expect(markNotificationRead).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText('Task failed')).not.toBeInTheDocument());
  });

  it('does not expose Operations links to non-admin users', async () => {
    renderStatus({ listNotifications: async () => ({ notifications: [{ notificationId: 'failed', title: 'Workflow failed', severity: 'error', planId: 'plan-1' }], unreadCount: 1 }) });
    fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
    expect(await screen.findByText('Workflow failed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open run' })).not.toBeInTheDocument();
  });

  it('stops a task question and invalidates the task board immediately', async () => {
    let pending = [{ questionId: 'question-1', runId: 'run-1', agentId: 'agent-1', questions: [
      { header: 'Confirm', question: 'Should I continue?', type: 'single', options: [{ label: 'Yes' }] },
    ] }];
    const stopQuestion = vi.fn(async () => { pending = []; return { cancelled: true }; });
    const { client } = renderStatus({
      listPendingQuestions: async () => ({ questions: pending }),
      stopQuestion,
    });
    const tasksKey = ['tasks', 'user-1', null] as const;
    client.setQueryData(tasksKey, { tasks: [] });
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
    await screen.findByText('Should I continue?');
    fireEvent.click(screen.getByRole('button', { name: 'Stop run' }));

    await waitFor(() => expect(stopQuestion).toHaveBeenCalledWith({ questionId: 'question-1', runId: 'run-1' }));
    await waitFor(() => expect(client.getQueryState(tasksKey)?.isInvalidated).toBe(true));
  });

  it('restores a question and reports a real conflict instead of treating it as resolved', async () => {
    const stopQuestion = vi.fn(async () => {
      throw { status: 409, message: 'The pending question belongs to a different channel.' };
    });
    renderStatus({
      listPendingQuestions: async () => ({ questions: [{
        questionId: 'question-1',
        runId: 'run-1',
        agentId: 'agent-1',
        questions: [{ header: 'Confirm', question: 'Should I continue?', type: 'single', options: [{ label: 'Yes' }] }],
      }] }),
      stopQuestion,
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
    await screen.findByText('Should I continue?');
    fireEvent.click(screen.getByRole('button', { name: 'Stop run' }));

    expect(await screen.findByText('Run not stopped')).toBeInTheDocument();
    expect(screen.getByText('The data has changed. Reload and try again.')).toBeInTheDocument();
    expect(screen.getByText('Should I continue?')).toBeInTheDocument();
  });
});
