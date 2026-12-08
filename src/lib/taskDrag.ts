export const OPENPARROT_TASK_MIME = 'application/x-openparrot-task-id';

export function writeTaskDragPayload(dataTransfer: DataTransfer, taskId: string) {
  dataTransfer.effectAllowed = 'move';
  try {
    dataTransfer.setData(OPENPARROT_TASK_MIME, taskId);
  } catch {
    // WebKit builds differ in their support for custom drag MIME types.
  }
  dataTransfer.setData('text/plain', taskId);
}

export function readTaskDragPayload(dataTransfer: DataTransfer, fallback = '') {
  let custom = '';
  try {
    custom = dataTransfer.getData(OPENPARROT_TASK_MIME).trim();
  } catch {
    // Fall through to the portable text payload and the synchronous ref.
  }
  return custom || dataTransfer.getData('text/plain').trim() || fallback.trim();
}
