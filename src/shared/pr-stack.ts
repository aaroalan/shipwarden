import { pluralize } from './format';
import type { PullRequest, PullRequestState } from './github';

// The stack of a pull request. A pull request stacks on the pull request whose head branch is its base branch.

/** One pull request of a stack. */
export interface StackPullRequest {
    number: number;
    title: string;
    url: string;
    state: PullRequestState;
    isDraft: boolean;
    baseRefName: string;
    headRefName: string;
    /** The combined state of the checks of the head commit: SUCCESS, FAILURE, ERROR, PENDING, or EXPECTED. Null without checks. */
    checks: string | null;
}

/** The pull requests next to the branches of one step of the walk. */
export interface StackStep {
    /** The pull request whose head branch is the base branch of the lower pull request. Null when there is none. */
    below: StackPullRequest | null;
    /** The open pull requests whose base branch is the head branch of the upper pull request. */
    above: StackPullRequest[];
}

/** The stack of a pull request. */
export interface PullRequestStack {
    /** The pull requests of the stack, the bottom first. The list contains the current pull request. */
    items: StackPullRequest[];
    /** The number of the current pull request. */
    current: number;
    /**
     * The open pull requests that also stack on a pull request of the list, but are not in the list. The list follows
     * only one pull request at each level: the oldest.
     */
    others: number;
}

/** The maximum number of pull requests below and above the current pull request. */
export const STACK_DEPTH = 10;

/**
 * Returns the pull requests below and above the branches. `down` is a base branch, and `up` is a head branch. Null
 * skips that side.
 */
export type StackStepFetcher = (down: string | null, up: string | null) => Promise<StackStep>;

/** The stack entry of a loaded pull request. */
export function stackEntryOf(pr: PullRequest, checks: string | null = null): StackPullRequest {
    return {
        number: pr.number,
        title: pr.title,
        url: pr.url,
        state: pr.state,
        isDraft: pr.isDraft,
        baseRefName: pr.baseRefName,
        headRefName: pr.headRefName,
        checks
    };
}

/** Checks a stack entry from the page. Returns undefined when a field is missing or has the wrong type. */
export function stackEntryFrom(value: unknown): StackPullRequest | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const item = value as Record<string, unknown>;
    const text = (key: string) => (typeof item[key] === 'string' ? (item[key] as string) : undefined);
    const state = text('state');
    if (!Number.isInteger(item.number) || (item.number as number) <= 0) return undefined;
    if (state !== 'OPEN' && state !== 'CLOSED' && state !== 'MERGED') return undefined;
    const base = text('baseRefName');
    const head = text('headRefName');
    if (!base || !head) return undefined;
    return {
        number: item.number as number,
        title: text('title') ?? '',
        url: text('url') ?? '',
        state,
        isDraft: item.isDraft === true,
        baseRefName: base,
        headRefName: head,
        checks: text('checks') ?? null
    };
}

/**
 * Finds the stack of a pull request. Each step asks for the pull request below and the pull requests above at the same
 * time, so a stack of n levels needs about n requests. The walk stops at STACK_DEPTH on each side, and at a pull
 * request that is already in the list.
 */
export async function walkStack(current: StackPullRequest, fetchStep: StackStepFetcher): Promise<PullRequestStack> {
    const seen = new Set([current.number]);
    const below: StackPullRequest[] = [];
    const above: StackPullRequest[] = [];
    let others = 0;
    let down: string | null = current.baseRefName;
    // A closed or merged pull request gets no new pull requests above it.
    let up: string | null = current.state === 'OPEN' ? current.headRefName : null;
    while (down !== null || up !== null) {
        const step = await fetchStep(down, up);
        if (down !== null) {
            const next = step.below && !seen.has(step.below.number) && below.length < STACK_DEPTH ? step.below : null;
            if (next) {
                seen.add(next.number);
                below.unshift(next);
            }
            down = next ? next.baseRefName : null;
        }
        if (up !== null) {
            const children = step.above.filter(pr => !seen.has(pr.number)).sort((a, b) => a.number - b.number);
            const next = above.length < STACK_DEPTH ? children[0] : undefined;
            others += Math.max(0, children.length - 1);
            if (next) {
                seen.add(next.number);
                above.push(next);
            }
            up = next ? next.headRefName : null;
        }
    }
    return { items: [...below, current, ...above], current: current.number, others };
}

/** True when the pull request is in a stack: at least one other pull request is below or above it. */
export function isStacked(stack: PullRequestStack | null | undefined): boolean {
    return !!stack && stack.items.length > 1;
}

/** The short state of a stack entry, for the CLI and the page. */
export function stackStateText(pr: StackPullRequest): string {
    if (pr.state === 'MERGED') return 'merged';
    if (pr.state === 'CLOSED') return 'closed';
    if (pr.isDraft) return 'draft';
    return 'open';
}

/** The text of a stack for the CLI and the MCP tool, the top first, as GitHub shows a stack. */
export function stackText(stack: PullRequestStack): string {
    if (!isStacked(stack)) return `Pull request #${stack.current} is not in a stack.`;
    const lines = [`Stack of ${stack.items.length} pull requests, the top first:`];
    for (const pr of [...stack.items].reverse()) {
        const marker = pr.number === stack.current ? '→' : ' ';
        const checks = pr.checks ? `, checks ${pr.checks.toLowerCase()}` : '';
        lines.push(`${marker} #${pr.number}  ${pr.title}  [${stackStateText(pr)}${checks}]  ${pr.headRefName} → ${pr.baseRefName}`);
    }
    if (stack.others > 0) {
        const count = pluralize(stack.others, 'other open pull request');
        lines.push(`${count} also ${stack.others === 1 ? 'stacks' : 'stack'} on a pull request of this list.`);
    }
    return lines.join('\n');
}
