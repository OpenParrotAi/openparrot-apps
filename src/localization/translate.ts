import { messages, type MessageKey } from './messages';
import { getLocalization } from './store';

export function t(key: MessageKey, values: Record<string, string | number | null | undefined> = {}): string {
  const template = getLocalization().language === 'de' ? messages[key] : key;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => Object.hasOwn(values, name) ? (typeof values[name] === 'number' ? new Intl.NumberFormat(getLocalization().numberLocale, { maximumFractionDigits: 6 }).format(values[name] as number) : String(values[name] ?? '')) : match);
}
export function plural(count: number, forms: { one: MessageKey; other: MessageKey }, values: Record<string, string | number | null | undefined> = {}) {
  const category = new Intl.PluralRules(getLocalization().language).select(count);
  return t(category === 'one' ? forms.one : forms.other, { count, ...values });
}
const errorMessages: Record<string, MessageKey> = {
  "network_error": "The OpenParrot service could not be reached.",
  "backend_unavailable": "The backend is unavailable. Your changes have not been submitted. Try again when the connection returns.",
  "invalid_credentials": "Email or password is incorrect.",
  "validation_error": "Check your entries and try again.",
  "admin_required": "Administrator access is required.",
  "forbidden": "You do not have permission for this action.",
  "not_found": "The requested item is no longer available.",
  "conflict": "The data has changed. Reload and try again.",
  "rate_limited": "Too many requests. Please try again later.",
  "secure_storage_unavailable": "Secure session storage is unavailable.",
  "client_incompatible": "This app is not compatible with the connected backend.",
  "invalid_response": "The service returned an unexpected response.",
  "response_too_large": "The response is too large to display safely.",
  "invalid_reset_token": "The password reset link is invalid or has expired.",
  "dialog_error": "The file dialog could not be opened.",
  "dialog_cancelled": "The operation was cancelled.",
  "download_failed": "The download could not be completed.",
  "export_failed": "The export could not be saved.",
  "provider_currency_changed": "Provider currency has changed. Reload before saving.",
  "billing_currency_locked": "The billing currency is locked."
};
export function localizedError(code: string, knownMessage?: string, status?: number): string {
  if (code === 'invalid_localization') return t('The selected regional settings are not supported.');
  if (['unauthorized', 'not_authenticated', 'session_expired', 'invalid_session', 'stale_session'].includes(code) || status === 401)
    return t('Your session expired. Please sign in again.');
  // Only app-owned catalog text may be displayed verbatim; arbitrary backend
  // messages never leak implementation details or untranslated prose.
  if (knownMessage && Object.hasOwn(messages, knownMessage)) return t(knownMessage as MessageKey);
  if (knownMessage && Object.values(messages).includes(knownMessage as never)) return knownMessage;
  const alias = code === 'currency_locked' ? 'billing_currency_locked' : code === 'session_refresh_unreachable' ? 'network_error' : code;
  const key = errorMessages[alias] ?? errorMessages[({ 400: 'validation_error', 403: 'forbidden', 404: 'not_found', 409: 'conflict', 429: 'rate_limited' } as Record<number, string>)[status ?? 0] ?? ''];
  return key ? t(key) : t('Something went wrong. Please try again.');
}

// Render protocol enums without changing their stable wire values. Unknown
// values remain technical identifiers and are not treated as user prose.
export function enumLabel(value: string | undefined | null): string {
  if (!value) return t('Unknown');
  return Object.hasOwn(messages, value) ? t(value as MessageKey) : value;
}
