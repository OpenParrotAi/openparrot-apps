import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { UnstyledButton } from '@mantine/core';
import { useState } from 'react';
import { TasksPage } from '../pages/TasksPage';

const taskStatuses = [
  { value: 'backlog', get label() { return t("Backlog"); } },
  { value: 'todos', get label() { return t("Todos"); } },
  { value: 'in-progress', get label() { return t("In progress"); } },
  { value: 'done', get label() { return t("Done"); } },
  { value: 'failed', get label() { return t("Failed"); } },
] as const;

type TaskStatusFilter = (typeof taskStatuses)[number]['value'];

/**
 * The domain behavior remains owned by TasksPage. On mobile its five desktop
 * lanes are presented one at a time as a touch-friendly status list; task
 * details retain the explicit "Move to Todos" action used to dispatch work.
 */
export function MobileTasksPage({ isActive = true }: { isActive?: boolean }) {
  useLocalization();
  const [status, setStatus] = useState<TaskStatusFilter>('backlog');

  return (
    <section className="mobile-tasks-page" data-task-status={status}>
      <nav className="mobile-task-statuses" aria-label={t("Filter tasks by status")}>
        {taskStatuses.map((item) => (
          <UnstyledButton
            key={item.value}
            className="mobile-task-status"
            aria-pressed={status === item.value}
            onClick={() => setStatus(item.value)}
          >
            {item.label}
          </UnstyledButton>
        ))}
      </nav>
      <TasksPage isActive={isActive} />
    </section>
  );
}

