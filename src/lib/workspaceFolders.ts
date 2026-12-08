import { t } from '../localization/translate';
import { asList, asRecord } from '../types';

export interface WorkspaceFolderOption {
  value: string;
  label: string;
}

export function normalizeWorkspaceFolderPath(value: unknown) {
  const normalized = String(value ?? '').trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
  if (!normalized) return '';
  const parts = normalized.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) return undefined;
  return parts.join('/');
}

export function workspaceFolderOptions(value: unknown): WorkspaceFolderOption[] {
  const folders = asList(value, 'folders', 'Folders', 'entries', 'Entries', 'items', 'Items');
  const labels = new Map<string, string>([['', t("Workspace root")]]);
  for (const candidate of folders) {
    const record = asRecord(candidate);
    const path = normalizeWorkspaceFolderPath(record.path ?? record.Path);
    if (path === undefined || labels.has(path)) continue;
    const name = String(record.name ?? record.Name ?? '').trim();
    labels.set(path, path ? (name && name !== path ? `${path} — ${name}` : path) : t("Workspace root"));
  }
  return [...labels.entries()]
    .map(([folderPath, label]) => ({ value: folderPath, label }))
    .sort((left, right) => left.value === '' ? -1 : right.value === '' ? 1 : left.label.localeCompare(right.label));
}
