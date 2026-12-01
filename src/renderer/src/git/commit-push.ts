import type { GitChanges } from '@shared/git';

/** What the commit button does: commit and push, commit and force push, or only commit. */
export type CommitMode = 'push' | 'force' | 'commit';

/** The key of the stored commit mode. The value "true" is "Commit and push". */
export const COMMIT_PUSH_KEY = 'commit-and-push';

type BranchState = Pick<GitChanges, 'branch' | 'upstream' | 'upstreamGone' | 'ahead' | 'behind'>;

/** The push after a commit. */
export interface CommitPush {
    /** True when the branch can get a push after the commit. */
    allowed: boolean;
    /** The reason when the push is not allowed. */
    reason?: string;
    /**
     * True when the amend replaces a commit that the upstream already has. Then the push needs "--force-with-lease",
     * and ShipWarden asks first.
     */
    force: boolean;
    /** True when the branch can get a push with "--force-with-lease" after the commit. */
    forceAllowed: boolean;
    /** The reason when the force push is not allowed. */
    forceReason?: string;
}

/** Tells if the branch can get a push after the next commit, and how. */
export function commitPush(changes: BranchState, amend: boolean): CommitPush {
    if (!changes.branch) {
        const reason = 'A detached HEAD has no branch to push.';
        return { allowed: false, reason, force: false, forceAllowed: false, forceReason: reason };
    }
    const tracked = !!changes.upstream && !changes.upstreamGone;
    const forceReason = tracked ? undefined : 'The branch has no upstream branch to replace. Use "Commit and push".';
    if (tracked && changes.behind > 0) {
        return {
            allowed: false,
            reason: `${changes.upstream} has commits that the branch does not have. Pull or rebase first.`,
            force: false,
            forceAllowed: true
        };
    }
    return { allowed: true, force: amend && tracked && changes.ahead === 0, forceAllowed: tracked, forceReason };
}

/** The action of the commit button. A mode that the branch does not allow falls back to "commit". */
export function effectiveCommitMode(mode: CommitMode, plan: CommitPush): CommitMode {
    if (mode === 'push' && !plan.allowed) return 'commit';
    if (mode === 'force' && !plan.forceAllowed) return 'commit';
    return mode;
}

/** The text of the commit button. */
export function commitButtonLabel(mode: CommitMode, amend: boolean, staged: number): string {
    if (mode === 'push') return amend ? 'Amend and push' : 'Commit and push';
    if (mode === 'force') return amend ? 'Amend and force push' : 'Commit and force push';
    if (amend) return 'Amend commit';
    return staged ? `Commit ${staged} ${staged === 1 ? 'file' : 'files'}` : 'Commit';
}
