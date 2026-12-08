import { describe, expect, it, vi } from 'vitest';
import { OPENPARROT_TASK_MIME, readTaskDragPayload, writeTaskDragPayload } from '../lib/taskDrag';

function transfer() {
  const values = new Map<string, string>();
  return {
    effectAllowed: 'none',
    setData: vi.fn((type: string, value: string) => values.set(type, value)),
    getData: vi.fn((type: string) => values.get(type) ?? ''),
  } as unknown as DataTransfer;
}

describe('task drag payload', () => {
  it('writes a portable text payload and reads the task id', () => {
    const dataTransfer = transfer();
    writeTaskDragPayload(dataTransfer, 'task-1');
    expect(dataTransfer.effectAllowed).toBe('move');
    expect(dataTransfer.setData).toHaveBeenCalledWith(OPENPARROT_TASK_MIME, 'task-1');
    expect(dataTransfer.setData).toHaveBeenCalledWith('text/plain', 'task-1');
    expect(readTaskDragPayload(dataTransfer)).toBe('task-1');
  });

  it('falls back to text/plain or the synchronous drag reference', () => {
    const textTransfer = transfer();
    textTransfer.setData('text/plain', 'portable');
    expect(readTaskDragPayload(textTransfer)).toBe('portable');
    expect(readTaskDragPayload(transfer(), 'reference')).toBe('reference');
  });
});
