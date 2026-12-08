import type { ClientCompatibilityStatus, UpdateStatus, NotificationRecord, ComputeAlertEvent } from '../types';
import { t, enumLabel } from './translate';
import { getLocalization } from './store';
import { formatMoney, formatNumber } from './format';

export function compatibilityMessage(status: ClientCompatibilityStatus) {
  if (getLocalization().language === 'en' && status.message) return status.message;
  return status.state === 'incompatible' ? t('This app is not compatible with the connected backend.')
    : t('Backend compatibility is unverified. Check again or contact the administrator.');
}
export function updateMessage(status: UpdateStatus) {
  if (getLocalization().language === 'en' && status.message) return status.message;
  return status.state === 'available' ? t('A compatible app update is available.')
    : status.state === 'upToDate' ? t('This is the newest compatible app release available for this platform.')
      : t('Update information could not be loaded. Try again.');
}
export function notificationText(record: NotificationRecord): { title: string; message: string } {
  let metadata: Record<string, unknown> = {};
  try { metadata = JSON.parse(record.metadataJson ?? '{}') as Record<string, unknown>; } catch { /* Old notifications can lack metadata. */ }
  if (!metadata || typeof metadata !== 'object') metadata = {};
  if (record.source === 'usage_limits') {
    const exceeded = metadata.threshold === 'exceeded';
    const currency = String(metadata.CurrencyCode ?? 'USD');
    const money = metadata.Kind === 2 || metadata.Kind === 'Money';
    const used = money ? metadata.EstimatedCost : metadata.TotalTokens;
    const limit = money ? metadata.MoneyLimit : metadata.TokenLimit;
    const values = typeof used === 'number' && typeof limit === 'number'
      ? ' ' + t('Usage: {used} / {limit}.', { used: money ? formatMoney(used, currency) : formatNumber(used), limit: money ? formatMoney(limit, currency) : formatNumber(limit) }) : '';
    return { title: exceeded ? t('Usage limit reached') : t('Usage limit warning'), message: (exceeded ? t('Agent work is paused until the usage limit resets or an administrator resets it.') : t('Your usage has reached at least 80% of the limit.')) + values };
  }
  if (record.source === 'session' && metadata.type === 'chat-history-size')
    return { title: t('Chat history may need a refresh'), message: t('The chat uses about {count} input tokens. Consider refreshing its history.', { count: formatNumber(Number(metadata.inputTokens)) }) };
  // Agent-authored notifications are content and retain their original language.
  return { title: String(record.title ?? t('Notification')), message: String(record.message ?? '') };
}
export function computeAlertText(alert: ComputeAlertEvent) {
  return { title: t('{metric} on {target}', { metric: enumLabel(alert.metric), target: alert.targetId }),
    message: alert.transition === 'Recovered' ? t('Alert resolved') : t('Current value: {value}. Threshold: {threshold}.', { value: formatNumber(alert.value), threshold: formatNumber(alert.threshold) }) };
}
