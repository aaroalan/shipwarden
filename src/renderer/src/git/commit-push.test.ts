import { describe, expect, it } from 'vitest';
import { commitButtonLabel, commitPush, effectiveCommitMode } from './commit-push';

const changes = { branch: 'feature', upstream: 'origin/feature', upstreamGone: false, ahead: 1, behind: 0 };

describe('commitPush', () => {
    it('allows a normal push and a force push', () => {
        expect(commitPush(changes, false)).toEqual({ allowed: true, force: false, forceAllowed: true });
    });

    it('allows a push of a branch without an upstream, but no force push', () => {
        expect(commitPush({ ...changes, upstream: undefined, ahead: 0 }, true)).toMatchObject({ allowed: true, force: false, forceAllowed: false });
    });

    it('refuses a detached HEAD', () => {
        expect(commitPush({ ...changes, branch: undefined }, false)).toMatchObject({ allowed: false, forceAllowed: false });
    });

    it('refuses a normal push of a branch that is behind its upstream, but allows a force push', () => {
        expect(commitPush({ ...changes, behind: 2 }, false)).toMatchObject({ allowed: false, force: false, forceAllowed: true });
    });

    it('needs a force push to amend a commit that the upstream has', () => {
        expect(commitPush({ ...changes, ahead: 0 }, true)).toMatchObject({ allowed: true, force: true });
    });

    it('needs no force push to amend a commit that is not pushed', () => {
        expect(commitPush(changes, true).force).toBe(false);
    });

    it('needs no force push when the remote branch is gone, and allows none', () => {
        expect(commitPush({ ...changes, upstreamGone: true, ahead: 0 }, true)).toMatchObject({ force: false, forceAllowed: false });
    });
});

describe('effectiveCommitMode', () => {
    it('keeps an allowed mode', () => {
        expect(effectiveCommitMode('force', commitPush(changes, false))).toBe('force');
        expect(effectiveCommitMode('push', commitPush(changes, false))).toBe('push');
    });

    it('only commits when the branch does not allow the push', () => {
        expect(effectiveCommitMode('push', commitPush({ ...changes, behind: 1 }, false))).toBe('commit');
        expect(effectiveCommitMode('force', commitPush({ ...changes, upstream: undefined }, false))).toBe('commit');
    });
});

describe('commitButtonLabel', () => {
    it('names the push', () => {
        expect(commitButtonLabel('push', false, 3)).toBe('Commit and push');
        expect(commitButtonLabel('push', true, 0)).toBe('Amend and push');
        expect(commitButtonLabel('force', false, 1)).toBe('Commit and force push');
        expect(commitButtonLabel('force', true, 0)).toBe('Amend and force push');
    });

    it('counts the files of a commit only', () => {
        expect(commitButtonLabel('commit', false, 1)).toBe('Commit 1 file');
        expect(commitButtonLabel('commit', false, 0)).toBe('Commit');
        expect(commitButtonLabel('commit', true, 2)).toBe('Amend commit');
    });
});
