import { t } from '../localization/translate';

export type WorkspaceFileKind = 'markdown' | 'json' | 'text';

const fileTypes = {
  markdown: { extension: '.md', fallback: 'note' },
  json: { extension: '.json', fallback: 'file' },
  text: { extension: '.txt', fallback: 'file' },
} as const;

export function validateWorkspaceEntryName(rawName: string): string {
  const name = rawName.trim();
  if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) {
    throw new Error(t('Enter a name without path separators.'));
  }
  return name;
}

// Match WorkspaceFileService.NormalizeSlug; the backend remains authoritative.
function normalizeStem(name: string, fallback: string): string {
  if (!name.trim()) throw new Error(t('Enter a name without path separators.'));
  return name.trim()
    .toLowerCase()
    .replace(/[äöüß]/g, character => ({ ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' })[character]!)
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || fallback;
}

function normalizeFileName(rawName: string, extension: string, fallback: string): string {
  let stem = validateWorkspaceEntryName(rawName);
  const suffix = extension === '.md' && stem.toLowerCase().endsWith('.markdown') ? '.markdown' : extension;
  if (suffix && stem.toLowerCase().endsWith(suffix)) stem = stem.slice(0, -suffix.length);
  return normalizeStem(stem, fallback) + extension;
}

export function normalizeNewWorkspaceFileName(rawName: string, kind: WorkspaceFileKind): string {
  const { extension, fallback } = fileTypes[kind];
  return normalizeFileName(rawName, extension, fallback);
}

export function normalizeRenamedWorkspaceFileName(rawName: string, currentName: string): string {
  const name = validateWorkspaceEntryName(rawName);
  const currentDot = currentName.lastIndexOf('.');
  const currentExtension = currentDot >= 0 ? currentName.slice(currentDot).toLowerCase() : '';
  const knownType = Object.values(fileTypes).find(type => type.extension === currentExtension);
  if (knownType) return normalizeFileName(name, knownType.extension, 'file');

  // Other editable file types retain the backend's extension/fallback behavior.
  const dot = name.lastIndexOf('.');
  const extension = dot >= 0 && dot < name.length - 1 ? name.slice(dot).toLowerCase() : currentExtension;
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return normalizeStem(stem, 'file') + extension;
}
