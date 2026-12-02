import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, CircleCheck, CircleX, Clock } from 'lucide-react';
import { pluralize } from '@shared/format';
import { repoId, type PullRequest, type RepoRef } from '@shared/github';
import { isStacked, stackEntryOf, type StackPullRequest } from '@shared/pr-stack';
import { openPullRequestUrl } from '../pull-request-links';
import { keyRoots } from '../query-client';
import { CopyButton } from './CopyButton';
import { StateBadge } from './PullRequestParts';
import { Card, Chip, Count } from './ui';

/** The time that a loaded stack stays fresh. A change of the pull request patches the cached stack (see `patchStack`). */
const STACK_STALE_MS = 60_000;

/** The query of the stack of a pull request. The key has the branches and the state, so a new base branch loads a new stack. */
export function pullRequestStackQuery(repo: RepoRef, pr: PullRequest) {
    const current = stackEntryOf(pr);
    return {
        queryKey: [...keyRoots.pullRequestStack, repoId(repo), pr.number, pr.baseRefName, pr.headRefName, pr.state],
        queryFn: () => window.shipwarden.github.pullRequestStack(repo, current),
        staleTime: STACK_STALE_MS
    };
}

/** The checks of the head commit of a stack entry, as an icon and a short text. Nothing without checks. */
function StackChecks({ checks }: { checks: string | null }) {
    const icon = { size: 14, strokeWidth: 1.8 };
    if (checks === 'SUCCESS')
        return (
            <span className="checks-label passing">
                <CircleCheck {...icon} />
                Checks pass
            </span>
        );
    if (checks === 'FAILURE' || checks === 'ERROR')
        return (
            <span className="checks-label failing">
                <CircleX {...icon} />
                Checks fail
            </span>
        );
    if (checks === 'PENDING' || checks === 'EXPECTED')
        return (
            <span className="checks-label running">
                <Clock {...icon} />
                Running
            </span>
        );
    return null;
}

/**
 * A branch as a truncated chip. The copy button sits over the right end of the name and shows on hover, so it adds no
 * space. The tooltip of the chip shows the full name.
 */
function StackBranch({ name, side }: { name: string; side: 'head' | 'base' }) {
    return (
        <Chip mono className="pr-stack-branch" title={`${side === 'head' ? 'Head branch' : 'Base branch'}: ${name}`}>
            <span className="pr-stack-branch-name">{name}</span>
            <CopyButton text={name} title={`Copy the ${side} branch name`} size={11} className="branch-copy pr-stack-branch-copy" />
        </Chip>
    );
}

function StackRow({ item, current }: { item: StackPullRequest; current: boolean }) {
    const label = (
        <>
            <span className="pr-stack-number">#{item.number}</span>
            <span className="pr-stack-title">{item.title}</span>
        </>
    );
    return (
        <li className={`pr-stack-row${current ? ' current' : ''}`} aria-current={current ? 'page' : undefined}>
            <span className="pr-stack-main">
                {current ? (
                    <span className="pr-stack-open current">{label}</span>
                ) : (
                    <button type="button" className="pr-stack-open" title={`Open #${item.number}`} onClick={() => openPullRequestUrl(item.url)}>
                        {label}
                    </button>
                )}
                <span className="pr-stack-branches">
                    <StackBranch name={item.baseRefName} side="base" />
                    <span className="pr-stack-arrow" aria-hidden="true">
                        ←
                    </span>
                    <StackBranch name={item.headRefName} side="head" />
                </span>
            </span>
            <span className="pr-stack-meta">
                {current ? <Chip tone="info">This pull request</Chip> : <StackChecks checks={item.checks} />}
                <StateBadge pr={item} />
            </span>
        </li>
    );
}

/**
 * The stack of a pull request, as GitHub shows it: the pull requests below and above it, the top first. Shows nothing
 * when the pull request is not in a stack, or when the host has no stacks.
 *
 * The list starts collapsed. It stays open when the user opens another pull request of the same stack, and it closes
 * again for a pull request that is not in that stack.
 */
export function PullRequestStack({ repo, pr }: { repo: RepoRef; pr: PullRequest }) {
    const stack = useQuery(pullRequestStackQuery(repo, pr)).data;
    // The numbers of the stack that the user opened. Null while the list is collapsed.
    const [openStack, setOpenStack] = useState<number[] | null>(null);
    const listId = useId();
    if (!stack || !isStacked(stack)) return null;
    const open = openStack?.includes(pr.number) ?? false;
    const toggle = () => setOpenStack(open ? null : stack.items.map(item => item.number));
    const below = stack.items.findIndex(item => item.number === stack.current);
    const above = stack.items.length - below - 1;
    // For example "2 pull requests below this one." or "1 pull request above and 2 below this one."
    const sides = [above > 0 && ([above, 'above'] as const), below > 0 && ([below, 'below'] as const)].filter(side => side !== false);
    const where = sides.map(([count, side], index) => `${index === 0 ? pluralize(count, 'pull request') : count} ${side}`).join(' and ');
    const others = stack.others > 0 ? ` ${pluralize(stack.others, 'other pull request')} also ${stack.others === 1 ? 'stacks' : 'stack'} on this list.` : '';
    return (
        <Card as="section" className="pr-stack">
            <h3 className="pr-stack-heading">
                <button type="button" className="card-header pr-stack-toggle" aria-expanded={open} aria-controls={listId} onClick={toggle}>
                    <ChevronRight size={14} strokeWidth={1.8} className={`group-chevron${open ? ' open' : ''}`} aria-hidden="true" />
                    <span className="card-heading">
                        <span className="card-title-row">
                            <span className="card-title">Stack</span>
                            <Count value={stack.items.length} />
                        </span>
                        <span className="card-description">
                            {where} this one.{open ? ' The top is first.' : ''}
                            {others}
                        </span>
                    </span>
                </button>
            </h3>
            {open && (
                <ol id={listId} className="pr-stack-list">
                    {[...stack.items].reverse().map(item => (
                        <StackRow key={item.number} item={item} current={item.number === stack.current} />
                    ))}
                </ol>
            )}
        </Card>
    );
}
