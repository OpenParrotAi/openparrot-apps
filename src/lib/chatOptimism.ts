import type { ChatMessage, JsonRecord, MessageAttachment } from '../types';
import { asRecord, idOf } from '../types';
import { isUserMessage, messageContent } from './agentQuestions';

export interface OptimisticChatEntry {
  clientId: string;
  agentId: string;
  chatSessionId?: string;
  scopeKey?: string;
  requestText: string;
  attachments: MessageAttachment[];
  timestamp: string;
  knownServerIds: string[];
  knownServerCount: number;
  message: ChatMessage;
}

const attachmentsOf = (message: ChatMessage) => {
  const value = message.attachments ?? message.Attachments;
  return Array.isArray(value) ? value.map((item) => asRecord(item)) : [];
};

const fileNames = (attachments: Array<MessageAttachment | JsonRecord>) => attachments
  .map((attachment) => { const record = asRecord(attachment); return String(record.fileName ?? record.FileName ?? '').trim(); })
  .filter(Boolean)
  .sort();

function matches(entry: OptimisticChatEntry, message: ChatMessage, index: number) {
  if (!isUserMessage(message)) return false;
  const id = idOf(message, 'messageId', 'MessageId', 'id');
  const isNew = id ? !entry.knownServerIds.includes(id) : index >= entry.knownServerCount;
  if (!isNew || messageContent(message) !== entry.requestText) return false;
  const expectedFiles = fileNames(entry.attachments);
  const actualFiles = fileNames(attachmentsOf(message));
  return !expectedFiles.length || !actualFiles.length || expectedFiles.join('\n') === actualFiles.join('\n');
}

export function reconcileOptimisticMessages(serverMessages: ChatMessage[], entries: OptimisticChatEntry[]) {
  const claimed = new Set<number>();
  const confirmedIds = new Set<string>();
  for (const entry of entries) {
    const index = serverMessages.findIndex((message, candidateIndex) => !claimed.has(candidateIndex) && matches(entry, message, candidateIndex));
    if (index >= 0) {
      claimed.add(index);
      confirmedIds.add(entry.clientId);
    }
  }
  return {
    confirmedIds,
    unconfirmed: entries.filter((entry) => !confirmedIds.has(entry.clientId)),
  };
}

export function chronologicalMessages(messages: ChatMessage[]) {
  return messages.map((message, index) => ({ message, index })).sort((left, right) => {
    const leftRaw = left.message.timestamp ?? left.message.Timestamp ?? left.message.createdAt ?? left.message.CreatedAt ?? left.message.requestedAt ?? left.message.RequestedAt;
    const rightRaw = right.message.timestamp ?? right.message.Timestamp ?? right.message.createdAt ?? right.message.CreatedAt ?? right.message.requestedAt ?? right.message.RequestedAt;
    const leftTime = typeof leftRaw === 'string' ? Date.parse(leftRaw) : Number.NaN;
    const rightTime = typeof rightRaw === 'string' ? Date.parse(rightRaw) : Number.NaN;
    if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) return leftTime - rightTime;
    return left.index - right.index;
  }).map(({ message }) => message);
}
