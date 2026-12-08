import { describe, expect, it } from 'vitest';
import { normalizeNewWorkspaceFileName, normalizeRenamedWorkspaceFileName, type WorkspaceFileKind } from '../lib/workspaceFileNames';

describe('Personal Vault file names', () => {
  it.each<[string, WorkspaceFileKind, string]>([
    ['meeting-notes.md', 'markdown', 'meeting-notes.md'],
    [' Meine Notiz ÄÖ.md ', 'markdown', 'meine-notiz-aeoe.md'],
    ['Über Café Prozess.MARKDOWN', 'markdown', 'ueber-cafe-prozess.md'],
    ['Résumé Straße', 'markdown', 'resume-strasse.md'],
    ['Cafe\u0301', 'markdown', 'cafe.md'],
    [' -- Notes__ & !!! 2026 -- ', 'markdown', 'notes-2026.md'],
    ['ÄÖÜß Configuration.JSON', 'json', 'aeoeuess-configuration.json'],
    ['Read Me.TXT', 'text', 'read-me.txt'],
    ['⚡', 'markdown', 'note.md'],
    ['⚡', 'json', 'file.json'],
    ['⚡', 'text', 'file.txt'],
    ['...md', 'markdown', 'note.md'],
  ])('normalizes %s as %s', (rawName, kind, expected) => {
    const normalized = normalizeNewWorkspaceFileName(rawName, kind);
    expect(normalized).toBe(expected);
    expect(normalizeNewWorkspaceFileName(normalized, kind)).toBe(expected);
  });

  it.each([
    ['Notes', 'original.md', 'notes.md'],
    ['Über Café.MARKDOWN', 'original.md', 'ueber-cafe.md'],
    ['Architecture', 'original.excalidraw', 'architecture.excalidraw'],
    ['Configuration.JSON', 'original.json', 'configuration.json'],
    ['Read Me', 'original.txt', 'read-me.txt'],
    ['New Script.TS', 'original.ts', 'new-script.ts'],
    ['New Script', 'original.ts', 'new-script.ts'],
    ['New Script.', 'original.ts', 'new-script.ts'],
    ['Old Note', 'original.markdown', 'old-note.markdown'],
    ['⚡', 'original.md', 'file.md'],
  ])('renames %s using the type of %s', (rawName, currentName, expected) => {
    expect(normalizeRenamedWorkspaceFileName(rawName, currentName)).toBe(expected);
  });

  it.each(['', '  ', '.', '..', '../outside', 'folder/name', 'folder\\name', '/name', 'name/'])('rejects unsafe or empty names: %s', rawName => {
    expect(() => normalizeNewWorkspaceFileName(rawName, 'markdown')).toThrow();
    expect(() => normalizeRenamedWorkspaceFileName(rawName, 'original.md')).toThrow();
  });
});
