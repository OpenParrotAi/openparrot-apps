import { describe, expect, it } from 'vitest';
import { projectNameComparator } from '../lib/projects';

describe('natural project name sorting', () => {
  it.each(['de', 'en'])('sorts numbers, case, umlauts and ties consistently (%s)', (language) => {
    const projects = [
      { projectId: 'z', name: 'Projekt 10' }, { projectId: 'b', name: 'projekt 2' },
      { projectId: 'a', name: 'Projekt 2' }, { projectId: 'ä', name: 'Äpfel' }, { projectId: 'n', name: 'Alpha' },
    ];
    expect([...projects].sort(projectNameComparator(language)).map((item) => item.projectId)).toEqual(['n', 'ä', 'a', 'b', 'z']);
    expect(projects[0]?.name).toBe('Projekt 10');
  });
});
