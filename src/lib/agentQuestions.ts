import type {
  AgentQuestionAnswer,
  AgentQuestionItem,
  AgentQuestionOption,
  AgentQuestionPrompt,
  AgentQuestionType,
  ChatMessage,
  JsonRecord,
  NotificationRecord,
  PendingQuestion,
  PendingQuestionState,
} from '../types';
import { asRecord } from '../types';

const valueFor = (record: JsonRecord, ...keys: string[]) => {
  for (const key of keys) if (record[key] !== undefined && record[key] !== null) return record[key];
  return undefined;
};

const stringFor = (record: JsonRecord, ...keys: string[]) => {
  const value = valueFor(record, ...keys);
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  return text || undefined;
};

const booleanFor = (record: JsonRecord, ...keys: string[]) => {
  const value = valueFor(record, ...keys);
  return value === true || String(value).toLowerCase() === 'true';
};

const arrayFor = (record: JsonRecord, ...keys: string[]) => {
  const value = valueFor(record, ...keys);
  return Array.isArray(value) ? value : [];
};

const parseJsonRecord = (value: unknown): JsonRecord | undefined => {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonRecord;
  if (typeof value !== 'string' || !value.trim()) return undefined;
  try {
    const decoded: unknown = JSON.parse(value);
    return decoded && typeof decoded === 'object' && !Array.isArray(decoded) ? decoded as JsonRecord : undefined;
  } catch {
    return undefined;
  }
};

const questionType = (value: unknown): AgentQuestionType => {
  const normalized = String(value ?? '').toLowerCase();
  if (normalized === 'multiple') return 'multiple';
  if (normalized === 'open' || normalized === 'text') return 'open';
  return 'single';
};

const parseOption = (value: unknown): AgentQuestionOption | undefined => {
  const record = asRecord(value);
  const label = stringFor(record, 'label', 'Label');
  if (!label) return undefined;
  return { label, description: stringFor(record, 'description', 'Description') ?? null };
};

const parseQuestion = (value: unknown, index: number): AgentQuestionItem | undefined => {
  const record = asRecord(value);
  const question = stringFor(record, 'question', 'Question');
  if (!question) return undefined;
  return {
    index,
    header: stringFor(record, 'header', 'Header') ?? '',
    question,
    type: questionType(valueFor(record, 'type', 'Type')),
    options: arrayFor(record, 'options', 'Options').map(parseOption).filter((option): option is AgentQuestionOption => Boolean(option)),
    allowCustom: booleanFor(record, 'allowCustom', 'AllowCustom'),
  };
};

export function parseQuestionPrompt(
  source: unknown,
  fallback: { questionId?: string; runId?: string } = {},
): AgentQuestionPrompt | undefined {
  const record = parseJsonRecord(source);
  if (!record) return undefined;
  const questions = arrayFor(record, 'questions', 'Questions')
    .map(parseQuestion)
    .filter((question): question is AgentQuestionItem => Boolean(question));
  if (!questions.length) return undefined;
  const questionId = stringFor(record, 'questionId', 'QuestionId') ?? fallback.questionId ?? '';
  const runId = stringFor(record, 'runId', 'RunId') ?? fallback.runId ?? '';
  if (!questionId || !runId) return undefined;
  return { questionId, runId, questions };
}

interface EmbeddedQuestionPrompt {
  prompt: AgentQuestionPrompt;
  start: number;
  end: number;
}

export interface AgentQuestionMessagePresentation {
  prompt?: AgentQuestionPrompt;
  content: string;
}

const jsonObjectEnd = (value: string, start: number) => {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < value.length; index += 1) {
    const character = value[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === '{') depth += 1;
    else if (character === '}') {
      depth -= 1;
      if (depth === 0) return index + 1;
      if (depth < 0) return undefined;
    }
  }
  return undefined;
};

const embeddedQuestionPrompt = (
  content: string,
  fallback: { questionId?: string; runId?: string },
): EmbeddedQuestionPrompt | undefined => {
  let match: EmbeddedQuestionPrompt | undefined;
  for (let start = content.indexOf('{'); start >= 0; start = content.indexOf('{', start + 1)) {
    const end = jsonObjectEnd(content, start);
    if (!end) continue;
    const prompt = parseQuestionPrompt(content.slice(start, end), fallback);
    if (prompt) match = { prompt, start, end };
  }
  return match;
};

const removeEmbeddedPayload = (content: string, embedded: EmbeddedQuestionPrompt) => {
  let { start, end } = embedded;
  const before = content.slice(0, start);
  const openingFence = before.match(/(^|\n)[ \t]*```(?:json)?[ \t]*\n[ \t]*$/i);
  if (openingFence?.index !== undefined) start = openingFence.index + (openingFence[1] === '\n' ? 1 : 0);

  const after = content.slice(end);
  const closingFence = after.match(/^[ \t]*\n?[ \t]*```[ \t]*(?:\n|$)/);
  if (closingFence) end += closingFence[0].length;

  return `${content.slice(0, start)}${content.slice(end)}`.trim();
};

/**
 * Resolves a structured agent question and the safe Markdown that may accompany it.
 * Connect can return the question contract in metadata, as the whole content value,
 * or appended to an ordinary assistant explanation. Only a fully validated question
 * contract is removed, so unrelated JSON and malformed payloads remain visible.
 */
export function agentQuestionMessagePresentation(message: ChatMessage): AgentQuestionMessagePresentation {
  const record = message as JsonRecord;
  const fallback = {
    questionId: stringFor(record, 'questionId', 'QuestionId'),
    runId: stringFor(record, 'runId', 'RunId'),
  };
  const content = messageContent(message);
  const embedded = embeddedQuestionPrompt(content, fallback);
  for (const source of [
    valueFor(record, 'metadataJson', 'MetadataJson'),
    valueFor(record, 'metadata', 'Metadata'),
  ]) {
    const prompt = parseQuestionPrompt(source, fallback);
    if (prompt) {
      const matchingEmbedded = embedded
        && embedded.prompt.questionId === prompt.questionId
        && embedded.prompt.runId === prompt.runId
        ? embedded
        : undefined;
      return { prompt, content: matchingEmbedded ? removeEmbeddedPayload(content, matchingEmbedded) : content };
    }
  }
  if (embedded) return { prompt: embedded.prompt, content: removeEmbeddedPayload(content, embedded) };
  return { content };
}

export function questionPromptFromMessage(message: ChatMessage): AgentQuestionPrompt | undefined {
  return agentQuestionMessagePresentation(message).prompt;
}

export function questionPromptFromPending(question: PendingQuestion): AgentQuestionPrompt | undefined {
  const record = question as JsonRecord;
  const fallback = {
    questionId: stringFor(record, 'questionId', 'QuestionId'),
    runId: stringFor(record, 'runId', 'RunId'),
  };
  const direct = parseQuestionPrompt(record, fallback);
  if (direct) return direct;
  const embedded = valueFor(record, 'prompt', 'Prompt');
  return parseQuestionPrompt(embedded, fallback);
}

export interface QuestionAskerIdentity {
  askingAgentId?: string;
  askingAgentDisplayName?: string;
  ownerAgentId?: string;
  displayName: string;
}

const questionIdentityFromRecords = (
  records: Array<JsonRecord | undefined>,
  fallback?: QuestionAskerIdentity,
): QuestionAskerIdentity => {
  const firstString = (...keys: string[]) => {
    for (const record of records) {
      if (!record) continue;
      const value = stringFor(record, ...keys);
      if (value) return value;
    }
    return undefined;
  };
  const askingAgentId = firstString('askingAgentId', 'AskingAgentId') ?? fallback?.askingAgentId;
  const askingAgentDisplayName = firstString('askingAgentDisplayName', 'AskingAgentDisplayName')
    ?? fallback?.askingAgentDisplayName;
  const ownerAgentId = firstString('ownerAgentId', 'OwnerAgentId') ?? fallback?.ownerAgentId;
  return {
    askingAgentId,
    askingAgentDisplayName,
    ownerAgentId,
    displayName: askingAgentDisplayName ?? askingAgentId ?? 'Agent',
  };
};

export function questionAskerFromPending(question: PendingQuestion): QuestionAskerIdentity {
  const record = question as JsonRecord;
  const explicitAsker = stringFor(record, 'askingAgentId', 'AskingAgentId');
  const askingAgentId = explicitAsker ?? stringFor(record, 'agentId', 'AgentId');
  const askingAgentDisplayName = stringFor(record, 'askingAgentDisplayName', 'AskingAgentDisplayName');
  return {
    askingAgentId,
    askingAgentDisplayName,
    ownerAgentId: stringFor(record, 'ownerAgentId', 'OwnerAgentId'),
    displayName: askingAgentDisplayName ?? askingAgentId ?? 'Agent',
  };
}

export function questionAskerFromMessage(
  message: ChatMessage,
  pendingQuestion?: PendingQuestion,
): QuestionAskerIdentity {
  const record = message as JsonRecord;
  const pendingIdentity = pendingQuestion ? questionAskerFromPending(pendingQuestion) : undefined;
  return questionIdentityFromRecords([
    record,
    parseJsonRecord(valueFor(record, 'metadataJson', 'MetadataJson')),
    parseJsonRecord(valueFor(record, 'metadata', 'Metadata')),
    parseJsonRecord(messageContent(message)),
  ], pendingIdentity);
}

export function questionPromptText(prompt: AgentQuestionPrompt) {
  if (prompt.questions.length === 1) return prompt.questions[0]!.question;
  return prompt.questions
    .map((question) => question.header ? `${question.header}: ${question.question}` : question.question)
    .join('\n\n');
}

export function messageContent(message: ChatMessage) {
  const record = message as JsonRecord;
  return stringFor(record, 'content', 'Content', 'message', 'Message', 'text', 'Text') ?? '';
}

export function messageKind(message: ChatMessage): 'question' | 'answer' | 'user' | 'assistant' | 'other' {
  const record = message as JsonRecord;
  const raw = valueFor(record, 'kind', 'Kind');
  const normalized = String(raw ?? '').toLowerCase();
  if (raw === 4 || normalized === '4' || normalized === 'agentquestion' || normalized === 'question') return 'question';
  if (raw === 5 || normalized === '5' || normalized === 'useranswer' || normalized === 'answer') return 'answer';
  if (raw === 0 || normalized === '0' || normalized === 'user') return 'user';
  if (raw === 1 || normalized === '1' || normalized === 'assistant') return 'assistant';
  const role = String(valueFor(record, 'role', 'Role') ?? '').toLowerCase();
  if (role === 'user' || role === '0') return 'user';
  if (role === 'assistant' || role === '1') return 'assistant';
  return 'other';
}

export const isUserMessage = (message: ChatMessage) => {
  const kind = messageKind(message);
  return kind === 'user' || kind === 'answer';
};

export interface AnswerDisplay {
  questionId?: string;
  displayText: string;
  answers: Array<{ header: string; selectedLabels: string[]; customText?: string }>;
}

export function parseAnswerDisplay(source: unknown): AnswerDisplay | undefined {
  const record = parseJsonRecord(source);
  if (!record || String(valueFor(record, 'status', 'Status') ?? '').toLowerCase() !== 'answered') return undefined;
  const answers = arrayFor(record, 'answers', 'Answers').map((value) => {
    const answer = asRecord(value);
    const labels = arrayFor(answer, 'selectedLabels', 'SelectedLabels')
      .map((label) => String(label ?? '').trim())
      .filter(Boolean);
    return {
      header: stringFor(answer, 'header', 'Header') ?? '',
      selectedLabels: labels,
      customText: stringFor(answer, 'customText', 'CustomText'),
    };
  }).filter((answer) => answer.selectedLabels.length || answer.customText);
  if (!answers.length) return undefined;
  const lines = answers.map((answer) => {
    const value = [...answer.selectedLabels, ...(answer.customText ? [answer.customText] : [])].join(', ');
    return answer.header ? `${answer.header}: ${value}` : value;
  });
  return {
    questionId: stringFor(record, 'questionId', 'QuestionId'),
    displayText: lines.join('\n'),
    answers,
  };
}

export function displayAnswers(prompt: AgentQuestionPrompt, answers: AgentQuestionAnswer[]) {
  return answers.map((answer) => {
    const question = prompt.questions.find((candidate) => candidate.index === answer.questionIndex);
    const value = [...answer.selectedLabels, ...(answer.customText?.trim() ? [answer.customText.trim()] : [])].join(', ');
    return question?.header ? `${question.header}: ${value}` : value;
  }).filter(Boolean).join('\n');
}

export function normalizePendingState(value: unknown): PendingQuestionState {
  const normalized = String(value ?? '').toLowerCase();
  if (value === 1 || normalized === '1' || normalized === 'answered') return 'answered';
  if (value === 2 || value === 4 || normalized === '2' || normalized === '4' || normalized === 'dismissed' || normalized === 'superseded') return 'dismissed';
  if (value === 3 || normalized === '3' || normalized === 'cancelled') return 'cancelled';
  return 'pending';
}

export function pendingQuestionFromNotification(notification: NotificationRecord): PendingQuestion | undefined {
  const record = notification as JsonRecord;
  if (String(valueFor(record, 'source', 'Source') ?? '').toLowerCase() !== 'user_question') return undefined;
  const metadata = parseJsonRecord(valueFor(record, 'metadataJson', 'MetadataJson', 'metadata', 'Metadata'));
  if (!metadata) return undefined;
  const questionId = stringFor(metadata, 'questionId', 'QuestionId');
  const runId = stringFor(metadata, 'runId', 'RunId') ?? stringFor(record, 'runId', 'RunId');
  if (!questionId || !runId) return undefined;
  return {
    ...metadata,
    questionId,
    runId,
    askingAgentId: stringFor(metadata, 'askingAgentId', 'AskingAgentId', 'agentId', 'AgentId'),
    agentId: stringFor(metadata, 'ownerAgentId', 'OwnerAgentId', 'agentId', 'AgentId') ?? stringFor(record, 'agentId', 'AgentId'),
    taskId: stringFor(record, 'taskId', 'TaskId'),
    createdAt: stringFor(record, 'createdAt', 'CreatedAt'),
  };
}

export const isAlreadyResolvedError = (error: unknown) => {
  const status = Number(asRecord(error).status);
  return status === 404 || status === 410;
};
