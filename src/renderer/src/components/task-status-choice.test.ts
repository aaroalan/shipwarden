import { describe, expect, it } from 'vitest';
import type { TaskStatus } from '@shared/tasks';
import { defaultTaskStatus, KEEP_STATUS, requestTaskStatus, taskStatusNote, type TaskStatusOptions } from './task-status-choice';

const status = (name: string): TaskStatus => ({ id: name.toLowerCase().replace(/ /g, '-'), name, category: 'in_progress' });
const open = status('Open');
const progress = status('In progress');
const options = (startStatus?: string, current = open): TaskStatusOptions => ({ statuses: [open, progress], current, startStatus });

describe('the task status of a new worktree', () => {
    it('selects the start status of the connection first', () => {
        expect(defaultTaskStatus(options('in PROGRESS'))).toBe('in-progress');
    });

    it('selects no change without a start status, with a missing one, or when the task has it already', () => {
        expect(defaultTaskStatus(options())).toBe(KEEP_STATUS);
        expect(defaultTaskStatus(options('Doing'))).toBe(KEEP_STATUS);
        expect(defaultTaskStatus(options('In progress', progress))).toBe(KEEP_STATUS);
    });

    it('sends the status name, or null for no change', () => {
        expect(requestTaskStatus(options(), 'in-progress')).toBe('In progress');
        expect(requestTaskStatus(options('In progress'), KEEP_STATUS)).toBeNull();
        expect(requestTaskStatus(options(), 'open')).toBeNull();
        expect(requestTaskStatus(options(), 'gone')).toBeNull();
    });

    it('tells where the default comes from', () => {
        expect(taskStatusNote(options('In progress'))).toContain('start status in Settings');
        expect(taskStatusNote(options('Doing'))).toContain('no status "Doing"');
        expect(taskStatusNote(options())).toContain('no start status');
    });
});
