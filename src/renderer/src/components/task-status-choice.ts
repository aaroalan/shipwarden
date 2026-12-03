import { findStartStatus, type TaskStatus } from '@shared/tasks';

/** The choices of the "Task status" field. No statuses: the task manager cannot change the status. */
export interface TaskStatusOptions {
    statuses: TaskStatus[];
    current: TaskStatus;
    /** The start status of the connection (Settings › Task managers). */
    startStatus?: string;
}

/** The value of the "Task status" field that keeps the status of the task. A status ID cannot have this value. */
export const KEEP_STATUS = '\u0000keep';

/** The value that the "Task status" field selects first: the start status of the connection, else no change. */
export function defaultTaskStatus(options: TaskStatusOptions): string {
    const start = findStartStatus(options.statuses, options.startStatus);
    return start && start.id !== options.current.id ? start.id : KEEP_STATUS;
}

/** The status for `NewWorktreeRequest.taskStatus`: a status name, or null for no change. */
export function requestTaskStatus(options: TaskStatusOptions, value: string): string | null {
    if (value === KEEP_STATUS) return null;
    const status = options.statuses.find(item => item.id === value);
    return status && status.id !== options.current.id ? status.name : null;
}

/** The note below the "Task status" field. It tells where the default comes from. */
export function taskStatusNote({ statuses, startStatus }: TaskStatusOptions): string {
    if (!startStatus) return 'Settings › Task managers has no start status for this task manager. The default is no change.';
    if (!findStartStatus(statuses, startStatus))
        return `This task has no status "${startStatus}" (the start status in Settings › Task managers). The default is no change.`;
    return 'The default is the start status in Settings › Task managers.';
}
