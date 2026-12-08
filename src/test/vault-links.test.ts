import { describe, expect, it } from 'vitest';
import { isExternalHttpLink, personalVaultPath, workflowResultPath } from '../lib/vaultLinks';

describe('personal vault links', () => {
  it.each([
    ['inbox/note.md', 'inbox/note.md'],
    ['folder\\canvas.excalidraw', 'folder/canvas.excalidraw'],
    ['vault://personal/inbox/project%20notes.markdown', 'inbox/project notes.markdown'],
    ['inbox/note.md#section', 'inbox/note.md'],
  ])('normalizes %s', (input, expected) => expect(personalVaultPath(input)).toBe(expected));

  it.each(['cs', 'css', 'csv', 'html', 'ts', 'tsx', 'js', 'jsx', 'xml', 'yaml', 'yml'])('opens a supported project source citation for .%s as a vault preview', (extension) => {
    expect(personalVaultPath(`vault://personal/Projects/project/source.${extension}`)).toBe(`Projects/project/source.${extension}`);
  });

  it.each([
    '../secret.md', '/absolute.md', 'file:///tmp/note.md', 'https://example.test/note.md',
    'vault://other/note.md', 'vault://user:secret@personal/note.md', 'folder/%2e%2e/secret.md', 'vault://personal/folder/%2e%2e/secret.md',
    'inbox/image.png', 'inbox//note.md',
  ])('rejects unsafe or unsupported reference %s', (input) => expect(personalVaultPath(input)).toBeUndefined());

  it('allows only credential-free HTTP(S) external links', () => {
    expect(isExternalHttpLink('https://openparrot.ai/docs')).toBe(true);
    expect(isExternalHttpLink('http://localhost/help')).toBe(true);
    expect(isExternalHttpLink('https://user:secret@example.test')).toBe(false);
    expect(isExternalHttpLink('javascript:alert(1)')).toBe(false);
  });
});

describe('workflow result links', () => {
  it('maps public and legacy workflow output references without treating them as vault paths', () => {
    expect(workflowResultPath('workflow://plan-1/nodes/writer/outputs/final.md')).toEqual({ planId: 'plan-1', path: 'nodes/writer/final.md' });
    expect(workflowResultPath('data/route/workflow-runs/plan-1/nodes/writer/outputs/final.md')).toEqual({ planId: 'plan-1', path: 'nodes/writer/final.md' });
    expect(personalVaultPath('data/route/workflow-runs/plan-1/nodes/writer/outputs/final.md')).toBeUndefined();
  });

  it.each(['workflow://plan-1/nodes/writer/outputs/../secret.md', 'data/route/workflow-runs/plan-1/nodes/writer/outputs/../secret.md'])('rejects traversal in %s', (reference) => {
    expect(workflowResultPath(reference)).toBeUndefined();
  });
});
