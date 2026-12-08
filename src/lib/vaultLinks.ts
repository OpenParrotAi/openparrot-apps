// Legacy file extensions remain navigable to the metadata/download view; this list does not grant editor support.
const supportedVaultExtensions = ['.md', '.markdown', '.excalidraw', '.json', '.txt', '.cs', '.css', '.csv', '.html', '.ts', '.tsx', '.js', '.jsx', '.xml', '.yaml', '.yml'];

export const personalVaultLocation = (path: string) => ({ pathname: '/vault', search: new URLSearchParams({ vaultPath: path }).toString() });

const decodeReference = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
};

export function personalVaultPath(reference: string): string | undefined {
  let candidate = reference.trim();
  if (!candidate || candidate.includes('\0')) return undefined;
  const decodedWhole = decodeReference(candidate.replaceAll('\\', '/'));
  if (!decodedWhole || decodedWhole.split('/').some((part) => part === '..')) return undefined;
  // Route's execution store is never a personal-vault location. Workflow references are
  // handled separately and authorization is enforced by the results workspace.
  if (decodedWhole.toLowerCase().startsWith('data/route/workflow-runs/')) return undefined;

  if (candidate.toLowerCase().startsWith('vault://')) {
    try {
      const url = new URL(candidate);
      if (url.protocol !== 'vault:' || url.hostname.toLowerCase() !== 'personal' || url.username || url.password || url.port || url.search) return undefined;
      candidate = url.pathname.replace(/^\/+/, '');
    } catch {
      return undefined;
    }
  } else {
    candidate = candidate.split('#', 1)[0] ?? '';
    if (/^[a-z][a-z\d+.-]*:/i.test(candidate) || candidate.startsWith('/') || candidate.startsWith('~') || /^[a-z]:[\\/]/i.test(candidate)) return undefined;
  }

  const decoded = decodeReference(candidate.replaceAll('\\', '/'));
  if (!decoded || decoded.startsWith('/') || /^[a-z]:[\\/]/i.test(decoded)) return undefined;
  const parts = decoded.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || part.includes('\0'))) return undefined;
  const normalized = parts.join('/');
  return supportedVaultExtensions.some((extension) => normalized.toLowerCase().endsWith(extension)) ? normalized : undefined;
}

export interface WorkflowResultPath { planId: string; path: string }

/** Maps public workflow refs and the old Route-internal output spelling to a virtual result path. */
export function workflowResultPath(reference: string): WorkflowResultPath | undefined {
  const candidate = reference.trim().replaceAll('\\', '/');
  let match = /^workflow:\/\/([^/]+)\/(.+)$/i.exec(candidate);
  if (match) {
    const planId = decodeReference(match[1] ?? '');
    const logical = decodeReference(match[2] ?? '');
    if (!planId || !logical || logical.includes('..')) return undefined;
    const output = /^nodes\/([^/]+)\/outputs\/(.+)$/.exec(logical);
    return { planId, path: output ? `nodes/${output[1]}/${output[2]}` : logical };
  }
  match = /^data\/route\/workflow-runs\/([^/]+)\/nodes\/([^/]+)\/outputs\/(.+)$/i.exec(candidate);
  if (!match || match.slice(1).some((part) => !part || part.includes('..'))) return undefined;
  return { planId: match[1]!, path: `nodes/${match[2]!}/${match[3]!}` };
}

export function isExternalHttpLink(reference: string): boolean {
  try {
    const url = new URL(reference);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
  } catch {
    return false;
  }
}
