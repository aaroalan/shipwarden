import { describe, expect, it } from 'vitest';
import { newPlan, newStep, type Plan } from './plans';
import type { StatsEvent } from './stats';
import {
    EMPTY_LINKS,
    linkKey,
    MAX_LINKS,
    mergedPullRequestOf,
    missingLinks,
    normalizeLinks,
    planLinks,
    pullRequestsOfTask,
    tasksOfPullRequest,
    withLinks,
    statsLinks,
    withoutLink,
    withoutLinks,
    worktreeLink,
    worktreeLinkKeys,
    type TaskPullRequest
} from './task-pull-requests';

const TASK = { connectionId: 'c1', pluginId: 'clickup', taskId: 't1', key: 'ENG-1', title: 'Login', url: 'https://tasks/t1' };

function link(change: Partial<TaskPullRequest> = {}, number = 7): TaskPullRequest {
    return {
        task: TASK,
        pullRequest: { repo: { owner: 'o', name: 'app' }, number, url: `https://github.com/o/app/pull/${number}` },
        source: 'worktree',
        createdAt: number,
        ...change
    };
}

describe('task pull request links', () => {
    it('keys a link by the task and the pull request, without case', () => {
        expect(linkKey(TASK, { repo: { owner: 'O', name: 'App' }, number: 7 })).toBe(linkKey(TASK, { repo: { owner: 'o', name: 'app' }, number: 7 }));
    });

    it('adds a link one time and keeps its source and time', () => {
        const one = withLinks(EMPTY_LINKS, [link()]);
        expect(Object.values(one.links)).toHaveLength(1);
        const again = withLinks(one, [link({ source: 'plan', createdAt: 99, branch: 'login' })]);
        const [only] = Object.values(again.links);
        expect(only).toMatchObject({ source: 'worktree', createdAt: 7, branch: 'login' });
        expect(withLinks(again, [link()])).toBe(again);
    });

    it('does not add an automatic link again after the user removed it', () => {
        const state = withoutLink(withLinks(EMPTY_LINKS, [link()]), linkKey(TASK, link().pullRequest));
        expect(state.links).toEqual({});
        expect(withLinks(state, [link()])).toBe(state);
        expect(missingLinks(state, [link()])).toEqual([]);
        const manual = withLinks(state, [link({ source: 'manual' })]);
        expect(Object.values(manual.links)).toHaveLength(1);
        expect(manual.removed).toEqual([]);
    });

    it('finds the pull requests of a task and the tasks of a pull request', () => {
        const other = { ...TASK, taskId: 't2', url: undefined };
        const state = withLinks(EMPTY_LINKS, [link({}, 8), link({}, 7), link({ task: other }, 7)]);
        expect(pullRequestsOfTask(state, 'c1', { id: 't1' }).map(item => item.pullRequest.number)).toEqual([7, 8]);
        expect(pullRequestsOfTask(state, 'c1', { id: 'new', url: 'https://tasks/t1' })).toHaveLength(2);
        expect(tasksOfPullRequest(state, { repo: { owner: 'O', name: 'app' }, number: 7 }).map(item => item.task.taskId)).toEqual(['t1', 't2']);
    });

    it('keeps only the newest links', () => {
        const many = Array.from({ length: MAX_LINKS + 1 }, (_, index) => link({ createdAt: index }, index + 1));
        const state = withLinks(EMPTY_LINKS, many);
        expect(Object.keys(state.links)).toHaveLength(MAX_LINKS);
        expect(pullRequestsOfTask(state, 'c1', { id: 't1' })[0].pullRequest.number).toBe(2);
    });

    it('reads a wrong file as no links', () => {
        expect(normalizeLinks(null)).toEqual(EMPTY_LINKS);
        expect(normalizeLinks({ links: { a: link() }, removed: ['x', 3] }).removed).toEqual(['x']);
    });
});

describe('automatic links', () => {
    it('links the pull request of a worktree from its web address', () => {
        const made = worktreeLink(
            { task: TASK, worktree: '/w/login', repo: '/r/app', branch: 'login', url: 'https://github.com/o/app/pull/7', number: 7, title: 'Add login' },
            5
        );
        expect(made).toMatchObject({
            pullRequest: { repo: { owner: 'o', name: 'app' }, number: 7, title: 'Add login' },
            repo: '/r/app',
            worktree: '/w/login',
            source: 'worktree'
        });
        expect(worktreeLink({ task: TASK, worktree: '/w/login', repo: '/r/app', url: 'not a link', number: 7 }, 5)).toBeUndefined();
    });

    it('links the plan steps that have a task and a pull request', () => {
        const base = newPlan('p1', 1);
        const done = {
            ...newStep('/r/app'),
            task: { kind: 'existing' as const, link: TASK },
            pr: { number: 7, url: 'https://github.com/o/app/pull/7', base: 'main' }
        };
        const noTask = { ...newStep('/r/app'), pr: { number: 8, url: 'https://github.com/o/app/pull/8', base: 'main' } };
        const plan: Plan = { ...base, steps: [done, noTask] };
        expect(planLinks([plan], 5)).toEqual([
            expect.objectContaining({ source: 'plan', repo: '/r/app', pullRequest: expect.objectContaining({ number: 7 }) })
        ]);
    });

    it('finds the worktree links of a worktree for a task, and removes them without a mark', () => {
        const state = withLinks(EMPTY_LINKS, [
            link({ worktree: '/w/login' }, 7),
            link({ worktree: '/w/login', source: 'manual' }, 8),
            link({ worktree: '/w/other' }, 9)
        ]);
        const keys = worktreeLinkKeys(state, '/w/login', TASK);
        expect(keys).toEqual([linkKey(TASK, link({}, 7).pullRequest)]);
        const after = withoutLinks(state, keys);
        expect(Object.keys(after.links)).toHaveLength(2);
        expect(after.removed).toEqual([]);
        expect(withoutLinks(after, keys)).toBe(after);
    });

    it('uses a merged pull request only when it is the pull request of this worktree', () => {
        const worktree = { head: 'abc' };
        expect(mergedPullRequestOf(worktree, { state: 'MERGED', number: 7, url: 'u' }, undefined)).toEqual({ number: 7, url: 'u' });
        expect(mergedPullRequestOf(worktree, { state: 'OPEN', number: 7, url: 'u' }, undefined)).toBeUndefined();
        expect(mergedPullRequestOf(worktree, null, { number: 5, headSha: 'abc' })).toEqual({ number: 5 });
        expect(mergedPullRequestOf(worktree, null, { number: 5, headSha: 'old' })).toBeUndefined();
    });
});

describe('statsLinks', () => {
    const start = (at: number, worktree: string, task: string): StatsEvent => ({ v: 1, at, type: 'start', worktree, task });
    const ci = (at: number, worktree: string, number: number): StatsEvent => ({
        v: 1,
        at,
        type: 'ci',
        worktree,
        repo: 'o/app',
        number,
        sha: 'a',
        ci: 'passed'
    });

    it('joins the start of a task with the pull requests of its worktree', () => {
        const events = [
            start(1, '/w/login', 'ENG-1 Login'),
            ci(2, '/w/login', 7),
            ci(3, '/w/login', 7),
            { v: 1, at: 4, type: 'merge', worktree: '/w/login', number: 7, url: 'https://github.com/o/app/pull/7' } as StatsEvent,
            ci(5, '/w/other', 9)
        ];
        expect(statsLinks(events, { key: 'ENG-1', title: 'Login' }, TASK)).toEqual([
            {
                task: TASK,
                pullRequest: { repo: { owner: 'o', name: 'app' }, number: 7, url: 'https://github.com/o/app/pull/7' },
                worktree: '/w/login',
                source: 'worktree',
                createdAt: 2
            }
        ]);
    });

    it('matches a task by its key after a change of the title', () => {
        expect(statsLinks([start(1, '/w/a', 'ENG-1 Old title'), ci(2, '/w/a', 7)], { key: 'ENG-1', title: 'New title' }, TASK)).toHaveLength(1);
        expect(statsLinks([start(1, '/w/a', 'ENG-10 Other'), ci(2, '/w/a', 7)], { key: 'ENG-1', title: 'Login' }, TASK)).toEqual([]);
    });

    it('stops at the next start in the same worktree folder', () => {
        const events = [start(1, '/w/a', 'ENG-1 Login'), ci(2, '/w/a', 7), start(3, '/w/a', 'ENG-2 Other'), ci(4, '/w/a', 8)];
        expect(statsLinks(events, { key: 'ENG-1', title: 'Login' }, TASK).map(item => item.pullRequest.number)).toEqual([7]);
    });
});
