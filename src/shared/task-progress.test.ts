import { describe, expect, it } from 'vitest';
import { progressText, taskProgress, type LaneFacts, type ProgressFacts, type ProgressPullRequest } from './task-progress';

const OPEN: ProgressPullRequest = { state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: 'APPROVED' };
const MERGED: ProgressPullRequest = { ...OPEN, state: 'MERGED' };

function lane(pullRequest: ProgressPullRequest, change: Partial<LaneFacts> = {}): LaneFacts {
    return { label: 'app#7', pullRequest, ...change };
}

function facts(change: Partial<ProgressFacts> = {}): ProgressFacts {
    return { hasWorktree: true, worktreeHasPullRequest: false, lanes: [], taskClosed: false, ...change };
}

/** One lane, as the pull request of the worktree. */
function one(pullRequest: ProgressPullRequest, change: Partial<ProgressFacts> = {}, ci?: LaneFacts['ci']): ProgressFacts {
    return facts({ worktreeHasPullRequest: true, lanes: [lane(pullRequest, { ci })], ...change });
}

/** The state of each step, in order. */
function states(input: ProgressFacts): string[] {
    return taskProgress(input).steps.map(step => `${step.id}:${step.state}`);
}

describe('taskProgress with one pull request or none', () => {
    it('has one step for each station, in order', () => {
        expect(taskProgress(facts()).steps.map(step => step.label)).toEqual(['Intake', 'Build', 'Pull request', 'CI', 'Review', 'Merge', 'Cleanup']);
    });

    it('shows a working agent on the build step', () => {
        expect(taskProgress(facts({ agentState: 'working' }))).toMatchObject({ current: 'build', state: 'working', summary: 'The agent is working.' });
        expect(states(facts({ agentState: 'working' }))).toEqual([
            'intake:done',
            'build:working',
            'pullRequest:todo',
            'ci:todo',
            'review:todo',
            'merge:todo',
            'cleanup:todo'
        ]);
    });

    it('waits for the user when the agent asks a question or no agent runs', () => {
        expect(taskProgress(facts({ agentState: 'waiting' })).state).toBe('waiting');
        expect(taskProgress(facts()).summary).toBe('No agent is running in the worktree.');
    });

    it('moves to the pull request step when the agent is done', () => {
        expect(taskProgress(facts({ agentState: 'done' }))).toMatchObject({ current: 'pullRequest', summary: 'The task has no pull request.' });
    });

    it('treats a pull request of the worktree as the end of the build, also while the agent works', () => {
        expect(taskProgress(one(OPEN, { agentState: 'working' }, 'running')).current).toBe('ci');
    });

    it('stops on a draft and on a closed pull request', () => {
        expect(taskProgress(one({ ...OPEN, isDraft: true })).summary).toBe('The pull request is a draft.');
        expect(taskProgress(one({ ...OPEN, state: 'CLOSED' })).state).toBe('blocked');
    });

    it('blocks on failed checks and waits while the checks are not known', () => {
        expect(taskProgress(one(OPEN, {}, 'failed'))).toMatchObject({ current: 'ci', state: 'blocked' });
        expect(taskProgress(one(OPEN))).toMatchObject({ current: 'ci', state: 'working' });
        expect(taskProgress(one(OPEN, {}, 'none')).current).toBe('merge');
    });

    it('follows the review decision', () => {
        expect(taskProgress(one({ ...OPEN, reviewDecision: 'REVIEW_REQUIRED' }, {}, 'passed'))).toMatchObject({ current: 'review', state: 'waiting' });
        expect(taskProgress(one({ ...OPEN, reviewDecision: 'CHANGES_REQUESTED' }, {}, 'passed')).state).toBe('blocked');
        expect(taskProgress(one({ ...OPEN, reviewDecision: null }, {}, 'passed')).current).toBe('merge');
    });

    it('shows conflicts and auto-merge on the merge step', () => {
        expect(taskProgress(one({ ...OPEN, mergeable: 'CONFLICTING' }, {}, 'passed')).state).toBe('blocked');
        expect(taskProgress(one({ ...OPEN, autoMerge: true }, {}, 'passed')).state).toBe('working');
        expect(taskProgress(one(OPEN, {}, 'passed')).summary).toBe('The pull request is ready to merge.');
    });

    it('treats a merged pull request as past CI and review, also without a worktree', () => {
        const merged = { ...MERGED, reviewDecision: 'REVIEW_REQUIRED' as const };
        expect(taskProgress(one(merged, {}, 'failed'))).toMatchObject({ current: 'cleanup', state: 'waiting' });
        const finished = taskProgress(one(merged, { hasWorktree: false, worktreeHasPullRequest: false, taskClosed: true }));
        expect(finished.current).toBeUndefined();
        expect(finished.state).toBe('done');
        expect(finished.steps.every(step => step.state === 'done')).toBe(true);
    });

    it('waits while a linked pull request loads', () => {
        expect(taskProgress(facts({ hasWorktree: false, lanes: [{ label: 'app#7' }] }))).toMatchObject({ current: 'pullRequest', state: 'working' });
    });

    it('marks the steps that an automation does', () => {
        const progress = taskProgress(facts({ automated: new Set(['ci', 'cleanup']) }));
        expect(progress.steps.filter(step => step.automated).map(step => step.id)).toEqual(['ci', 'cleanup']);
    });
});

describe('taskProgress with many pull requests', () => {
    const api = (pullRequest: ProgressPullRequest, ci?: LaneFacts['ci']) => lane(pullRequest, { label: 'api#3', ci });

    it('follows the lane that is furthest behind', () => {
        const progress = taskProgress(facts({ hasWorktree: false, lanes: [lane(MERGED), api(OPEN, 'failed')] }));
        expect(progress).toMatchObject({ current: 'ci', state: 'blocked', summary: 'api#3: One or more checks failed.' });
        expect(progress.lanes.map(item => `${item.label}:${item.state}`)).toEqual(['app#7:done', 'api#3:blocked']);
    });

    it('selects the worse state when two lanes are on the same step', () => {
        const progress = taskProgress(facts({ lanes: [lane(OPEN, { ci: 'running' }), api(OPEN, 'failed')], worktreeHasPullRequest: true }));
        expect(progress.summary).toBe('api#3: One or more checks failed.');
    });

    it('does not let a closed pull request hold the task back', () => {
        const progress = taskProgress(facts({ hasWorktree: false, lanes: [lane({ ...OPEN, state: 'CLOSED' }), api(MERGED)] }));
        expect(progress).toMatchObject({ current: 'cleanup', summary: 'All pull requests are merged. The task is still open.' });
    });

    it('keeps the build step while the agent of the worktree works on a branch without a pull request', () => {
        const progress = taskProgress(facts({ agentState: 'working', worktreeHasPullRequest: false, lanes: [api(OPEN, 'passed')] }));
        expect(progress.current).toBe('build');
    });
});

describe('progressText', () => {
    it('gives the summary and one line for each step', () => {
        const text = progressText(taskProgress(one(OPEN, { automated: new Set(['ci']) }, 'failed')));
        expect(text.split('\n')).toEqual([
            'One or more checks failed.',
            '[x] Intake',
            '[x] Build',
            '[x] Pull request',
            '[!] CI (automated)',
            '[ ] Review',
            '[ ] Merge',
            '[ ] Cleanup'
        ]);
    });

    it('adds a block for each pull request when the task has many', () => {
        const text = progressText(
            taskProgress(facts({ hasWorktree: false, lanes: [lane(MERGED, { url: 'https://pr/7' }), lane(OPEN, { label: 'api#3', ci: 'running' })] }))
        );
        expect(text).toContain('app#7  https://pr/7: The pull request is merged.');
        expect(text).toContain('api#3: The checks are running.\n  [x] Pull request\n  [~] CI');
    });
});
