import { t } from '../localization/translate';
import { notifications } from './notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './ipc';
import { queryKeys } from './query';
import { asList, asRecord, errorOf, type NotificationRecord, type PendingQuestion, type PendingQuestionState, type QuestionControl, type QuestionSubmission } from '../types';
import { isAlreadyResolvedError, normalizePendingState, pendingQuestionFromNotification } from './agentQuestions';

type ResolutionMap = Record<string, PendingQuestionState>;

interface UseAgentQuestionsOptions {
  automaticRefresh?: boolean;
  feedLocked?: boolean;
}

const questionIdOf = (question: PendingQuestion) => String(question.questionId ?? question.QuestionId ?? '');

function removePending(data: unknown, questionId: string) {
  if (Array.isArray(data)) return data.filter((item) => questionIdOf(asRecord(item) as PendingQuestion) !== questionId);
  const envelope = asRecord(data);
  const key = ['questions', 'Questions', 'items', 'Items'].find((candidate) => Array.isArray(envelope[candidate]));
  if (!key) return data;
  return { ...envelope, [key]: (envelope[key] as unknown[]).filter((item) => questionIdOf(asRecord(item) as PendingQuestion) !== questionId) };
}

function removeQuestionNotification(data: unknown, questionId: string) {
  const keep = (item: unknown) => {
    const question = pendingQuestionFromNotification(asRecord(item) as NotificationRecord);
    return !question || questionIdOf(question) !== questionId;
  };
  if (Array.isArray(data)) return data.filter(keep);
  const envelope = asRecord(data);
  const key = ['notifications', 'Notifications', 'items', 'Items'].find((candidate) => Array.isArray(envelope[candidate]));
  if (!key) return data;
  const current = envelope[key] as unknown[];
  const records = current.filter(keep);
  const removed = current.length - records.length;
  const unreadCount = Number(envelope.unreadCount ?? envelope.UnreadCount);
  return {
    ...envelope,
    [key]: records,
    ...(Number.isFinite(unreadCount) && removed > 0
      ? { unreadCount: Math.max(0, unreadCount - removed) }
      : {}),
  };
}

async function resolutionRequest(request: Promise<unknown>) {
  try {
    await request;
    return { alreadyResolved: false };
  } catch (error) {
    if (isAlreadyResolvedError(error)) return { alreadyResolved: true };
    throw error;
  }
}

export function useAgentQuestions({ automaticRefresh = false, feedLocked = false }: UseAgentQuestionsOptions = {}) {
  const client = useQueryClient();
  const automaticRefreshEnabled = automaticRefresh && !feedLocked;
  const questionsQuery = useQuery({
    queryKey: queryKeys.questions,
    queryFn: api.listPendingQuestions,
    enabled: automaticRefreshEnabled,
    staleTime: 0,
    refetchInterval: automaticRefreshEnabled ? 45_000 : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: automaticRefreshEnabled,
    refetchOnReconnect: automaticRefreshEnabled,
    refetchOnMount: automaticRefreshEnabled,
  });
  const notificationQuery = useQuery({
    queryKey: queryKeys.notifications,
    queryFn: api.listNotifications,
    enabled: automaticRefreshEnabled,
    staleTime: 0,
    refetchInterval: automaticRefreshEnabled ? 45_000 : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: automaticRefreshEnabled,
    refetchOnReconnect: automaticRefreshEnabled,
    refetchOnMount: automaticRefreshEnabled,
  });
  const resolutionsQuery = useQuery<ResolutionMap>({
    queryKey: queryKeys.questionResolutions,
    queryFn: async () => ({}),
    initialData: {},
    enabled: false,
    staleTime: Infinity,
  });

  const direct = asList<PendingQuestion>(questionsQuery.data, 'questions', 'Questions', 'items', 'Items')
    .filter((question) => normalizePendingState(question.state ?? question.State) === 'pending');
  const questionStatus = Number(asRecord(questionsQuery.error).status);
  const useFallback = !questionsQuery.data && (questionStatus === 404 || questionStatus === 405);
  const fallback = useFallback
    ? asList<NotificationRecord>(notificationQuery.data, 'notifications', 'Notifications', 'items', 'Items')
      .map(pendingQuestionFromNotification)
      .filter((question): question is PendingQuestion => Boolean(question))
    : [];
  const pending = direct.length || !useFallback ? direct : fallback;

  const setResolution = (questionId: string, state: PendingQuestionState) => {
    client.setQueryData<ResolutionMap>(queryKeys.questionResolutions, (current = {}) => ({ ...current, [questionId]: state }));
  };
  const refresh = () => {
    void client.invalidateQueries({ queryKey: queryKeys.usage });
    void client.invalidateQueries({ queryKey: ['tasks'] });
    void client.invalidateQueries({ predicate: (query) => query.queryKey[0] === 'messages' });
  };
  const beginResolution = async () => {
    await Promise.all([
      client.cancelQueries({ queryKey: queryKeys.questions }),
      client.cancelQueries({ queryKey: queryKeys.notifications }),
    ]);
  };
  const removeResolved = (questionId: string) => {
    client.setQueryData(queryKeys.questions, (current: unknown) => removePending(current, questionId));
    client.setQueryData(queryKeys.notifications, (current: unknown) => removeQuestionNotification(current, questionId));
  };
  const resolvedNotice = (alreadyResolved: boolean) => {
    if (alreadyResolved) notifications.show({ color: 'orange', get message() { return t("This question was already resolved elsewhere."); } });
  };
  const finishResolution = async (questionId: string, state: PendingQuestionState, alreadyResolved: boolean) => {
    await beginResolution();
    removeResolved(questionId);
    setResolution(questionId, state);
    resolvedNotice(alreadyResolved);
    refresh();
  };

  const answer = useMutation({
    mutationFn: (submission: QuestionSubmission) => resolutionRequest(api.answerQuestion(submission)),
    onMutate: beginResolution,
    onSuccess: (result, submission) => finishResolution(submission.questionId, 'answered', result.alreadyResolved),
    onError: (error) => { notifications.show({ color: 'red', get title() { return t("Answer not submitted"); }, message: errorOf(error).message }); },
  });
  const skip = useMutation({
    mutationFn: (control: QuestionControl) => resolutionRequest(api.skipQuestion(control)),
    onMutate: beginResolution,
    onSuccess: (result, control) => finishResolution(control.questionId, result.alreadyResolved ? 'answered' : 'dismissed', result.alreadyResolved),
    onError: (error) => { notifications.show({ color: 'red', get title() { return t("Question not skipped"); }, message: errorOf(error).message }); },
  });
  const stop = useMutation({
    mutationFn: (control: QuestionControl) => resolutionRequest(api.stopQuestion(control)),
    onMutate: beginResolution,
    onSuccess: (result, control) => finishResolution(control.questionId, result.alreadyResolved ? 'answered' : 'cancelled', result.alreadyResolved),
    onError: (error) => { notifications.show({ color: 'red', get title() { return t("Run not stopped"); }, message: errorOf(error).message }); },
  });

  const isBusy = (questionId: string) =>
    (answer.isPending && answer.variables?.questionId === questionId)
    || (skip.isPending && skip.variables?.questionId === questionId)
    || (stop.isPending && stop.variables?.questionId === questionId);

  return {
    pending,
    questionsQuery,
    notificationQuery,
    resolutions: resolutionsQuery.data,
    answer,
    skip,
    stop,
    isBusy,
  };
}
