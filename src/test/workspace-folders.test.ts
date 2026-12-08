import { describe, expect, it } from 'vitest';
import { normalizeWorkspaceFolderPath, workspaceFolderOptions } from '../lib/workspaceFolders';

describe('workspace move destinations', () => {
  it('normalizes separators and rejects malformed relative paths', () => {
    expect(normalizeWorkspaceFolderPath(' /projects\\notes/ ')).toBe('projects/notes');
    expect(normalizeWorkspaceFolderPath('../outside')).toBeUndefined();
    expect(normalizeWorkspaceFolderPath('projects//notes')).toBeUndefined();
  });

  it('keeps Root exactly once and accepts camelCase and PascalCase records', () => {
    expect(workspaceFolderOptions({ Folders: [
      { Path: '', Name: 'Root' },
      { path: '', name: 'Duplicate root' },
      { Path: 'archive', Name: 'Archive' },
      { path: 'archive', name: 'Duplicate archive' },
      { Path: 'projects\\active', Name: 'Active' },
    ] })).toEqual([
      { value: '', label: 'Workspace root' },
      { value: 'archive', label: 'archive — Archive' },
      { value: 'projects/active', label: 'projects/active — Active' },
    ]);
  });
});
