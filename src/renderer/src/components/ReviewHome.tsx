import { useMemo, useRef, useState } from 'react';
import { CircleX, Clock, FolderGit2, GitPullRequest, Plus } from 'lucide-react';
import { parseRepoId, repoId, repoLabel } from '@shared/github';
import { isWaiting, summarizeRepo, type QueueItem, type RepoReviewSummary } from '@shared/review-queue';
import { ageTone, formatAge, formatAgo, pluralize } from '@shared/format';
import { useIsSeen } from '../seen-store';
import { useIsSnoozed } from '../snooze-store';
import { timeAgo } from '../util';
import { focusFirstItem, moveListFocus } from '../keyboard/list-nav';
import { radioGroupKeys } from './keyboard';
import { refreshReviewOverview, useReviewOverview } from '../github/review-overview-store';
import { useGroups } from '../github/pr-group-store';
import type { PrGroup } from '@shared/pr-groups';
import { Dotted, KeyLegend, useInitialFocus, usePageKeys } from './ReviewParts';
import { EmptyState } from './EmptyState';
import { Age, Button, ButtonGroup, Count, cx, FilterField, PageHeader, RefreshButton, SkeletonRows } from './ui';

interface Props {
    queue: QueueItem[];
    /** The repository to focus first, for example the repository that the user came back from. */
    focusRepo?: string;
    onSelect(repo: string): void;
    onStartQueue(): void;
    onOpenSettings(): void;
    /** Opens the page of a PR group. */
    onOpenGroup(id: string): void;
    /** Makes a new PR group and opens its page. */
    onNewGroup(): void;
}

/** "In projects" or "All". It stays for the session. */
let savedMode: 'projects' | 'all' | undefined;

interface WaitingRow {
    id: string;
    summary: RepoReviewSummary;
}

interface IdleRow {
    id: string;
    /** The number of open pull requests. Undefined when the pull requests did not load. */
    open?: number;
    /** A line about the repository for the tooltip. */
    meta: string;
}

/** The name of a repository for the UI, from its ID. An Azure Repos repository shows as "organization/project/name". */
function label(id: string): string {
    return repoLabel(parseRepoId(id));
}

/** The name of a repository: the owner in the muted color, then the name. */
function RepoName({ id }: { id: string }) {
    const text = label(id);
    const slash = text.lastIndexOf('/');
    return (
        <span className="review-repo-label">
            {slash > 0 && <span className="review-repo-owner">{text.slice(0, slash)} / </span>}
            <strong>{text.slice(slash + 1)}</strong>
        </span>
    );
}

function matches(id: string, words: string[]): boolean {
    const text = id.toLowerCase();
    return words.every(word => text.includes(word));
}

/** The number of repositories of a group, for example "2 repos". */
function groupRepos(group: PrGroup): string {
    return pluralize(new Set(group.pullRequests.map(pr => repoId(pr.repo).toLowerCase())).size, 'repo');
}

/** The checks of a repository card. Only failed checks and running checks show. */
function RepoChecks({ summary }: { summary: RepoReviewSummary }) {
    const props = { size: 14, strokeWidth: 1.8 };
    if (summary.failing > 0)
        return (
            <span className="checks-label failing">
                <CircleX {...props} />
                {summary.failing} failing
            </span>
        );
    if (summary.running > 0)
        return (
            <span className="checks-label running">
                <Clock {...props} />
                Running
            </span>
        );
    return null;
}

/** A large number with a label below it. A zero shows in the muted color. */
function Stat({ value, label, tone }: { value: React.ReactNode; label: string; tone?: 'accent' | 'warning' | 'danger' }) {
    return (
        <div className="review-stat">
            <span className={cx('review-stat-value', value === 0 ? 'zero' : tone)}>{value}</span>
            <span className="review-stat-label">{label}</span>
        </div>
    );
}

/** A count of a repository card, with a label above it. */
function CardCount({ label, value, tone }: { label: string; value: number; tone?: 'accent' }) {
    return (
        <span className="review-card-count">
            <span>{label}</span>
            <span className={cx('review-card-count-value', value === 0 ? 'zero' : tone)}>{value}</span>
        </span>
    );
}

/**
 * The entry page of the Review view. The top part shows the repositories with pull requests that wait on the user.
 * The bottom part shows the other repositories: of the projects, or all repositories of the providers.
 */
export function ReviewHome({ queue, focusRepo, onSelect, onStartQueue, onOpenSettings, onOpenGroup, onNewGroup }: Props) {
    const { groups } = useGroups();
    const state = useReviewOverview();
    const [query, setQuery] = useState('');
    const [mode, setModeState] = useState<'projects' | 'all'>(savedMode ?? 'projects');
    const setMode = (value: 'projects' | 'all') => {
        savedMode = value;
        setModeState(value);
    };
    const rootRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLDivElement>(null);

    const entries = Object.values(state.repos);
    const anyLoaded = entries.some(entry => entry.data);
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    /** Without project repositories, the page shows all repositories. */
    const all = mode === 'all' || state.projectRepos.length === 0;

    const isSeen = useIsSeen();
    const isSnoozed = useIsSnoozed();
    const waiting = useMemo<WaitingRow[]>(
        () =>
            Object.values(state.repos)
                .flatMap(entry => (entry.data ? [{ id: entry.id, summary: summarizeRepo(entry.data, isSeen, isSnoozed) }] : []))
                .filter(row => isWaiting(row.summary))
                .sort((a, b) => (a.summary.oldest ?? '').localeCompare(b.summary.oldest ?? '') || a.id.localeCompare(b.id)),
        [state.repos, isSeen, isSnoozed]
    );

    const idle = useMemo<IdleRow[]>(() => {
        const busy = new Set(waiting.map(row => row.id.toLowerCase()));
        const ids = all ? (state.catalog ?? []).map(repoId) : state.projectRepos;
        const pushed = new Map((state.catalog ?? []).map(repo => [repoId(repo).toLowerCase(), repo.pushedAt]));
        return ids
            .filter(id => !busy.has(id.toLowerCase()))
            .map(id => {
                const entry = state.repos[id.toLowerCase()];
                if (entry?.data) {
                    const summary = summarizeRepo(entry.data, isSeen, isSnoozed);
                    const count = summary.openCount;
                    const open = count === 0 ? 'No open PRs' : pluralize(count, 'open PR');
                    return {
                        id: entry.id,
                        open: count,
                        meta: count > 0 && summary.lastActivity ? `${open} · last activity ${timeAgo(summary.lastActivity)}` : open
                    };
                }
                if (entry?.error) return { id, meta: 'Could not load the pull requests' };
                const push = pushed.get(id.toLowerCase());
                return { id, meta: push ? `Last push ${timeAgo(push)}` : entry?.loading ? 'Loading…' : '' };
            });
    }, [all, state.catalog, state.projectRepos, state.repos, waiting, isSeen, isSnoozed]);

    const shownGroups = groups.filter(group => matches(group.name, words));
    const shownWaiting = waiting.filter(row => matches(row.id, words));
    const shownIdle = idle.filter(row => matches(row.id, words));
    const oldest = queue[0]?.createdAt;
    const yourPrs = waiting.reduce((sum, row) => sum + row.summary.yourPrs, 0);
    const failing = waiting.reduce((sum, row) => sum + row.summary.failing, 0);
    const first = shownWaiting[0]?.id ?? shownIdle[0]?.id;

    usePageKeys(rootRef, listRef, {
        r: () => queue.length > 0 && onStartQueue()
    });
    useInitialFocus(listRef, focusRepo ? `[data-repo="${CSS.escape(focusRepo.toLowerCase())}"]` : undefined, anyLoaded || !!state.catalog);

    const loading = !anyLoaded && !state.catalog;
    const oldestTone = oldest ? ageTone(oldest) : 'muted';

    return (
        <div className="review-home" ref={rootRef}>
            <PageHeader
                icon={GitPullRequest}
                title="Review"
                scope={
                    state.projectRepos.length > 0 && (
                        <ButtonGroup role="radiogroup" label="Repositories" onKeyDown={radioGroupKeys}>
                            <Button role="radio" aria-checked={!all} tabIndex={!all ? 0 : -1} onClick={() => setMode('projects')}>
                                In projects
                            </Button>
                            <Button role="radio" aria-checked={all} tabIndex={all ? 0 : -1} onClick={() => setMode('all')}>
                                All
                            </Button>
                        </ButtonGroup>
                    )
                }
                filter={
                    <FilterField
                        value={query}
                        placeholder="Filter repositories"
                        onChange={setQuery}
                        onKeyDown={event => {
                            if (event.key === 'Enter' && first) onSelect(first);
                            if (event.key === 'ArrowDown' && focusFirstItem(listRef.current)) event.preventDefault();
                            if (event.key === 'Escape') {
                                event.preventDefault();
                                setQuery('');
                                event.currentTarget.blur();
                                focusFirstItem(listRef.current);
                            }
                        }}
                    />
                }
                actions={
                    <RefreshButton
                        size="lg"
                        refreshing={state.catalogLoading || entries.some(entry => entry.loading)}
                        onRefresh={() => refreshReviewOverview()}
                    />
                }
                primary={
                    <Button variant="primary" size="lg" className="review-queue-button" disabled={queue.length === 0} onClick={onStartQueue}>
                        Start review queue
                        {queue.length > 0 && <Count value={queue.length} tone="on-primary" />}
                    </Button>
                }
            />

            <div className="review-home-body" ref={listRef} onKeyDown={moveListFocus}>
                <div className="review-column">
                    {state.catalogError && <div className="form-error">{state.catalogError}</div>}
                    {loading && !state.catalogError && <SkeletonRows label="Loading pull requests" />}
                    {state.catalog?.length === 0 && (
                        <EmptyState
                            icon={FolderGit2}
                            title="No repositories"
                            actions={
                                <Button size="lg" onClick={onOpenSettings}>
                                    Open Settings › Code review
                                </Button>
                            }
                        >
                            The selected organizations have no repositories that you can access.
                        </EmptyState>
                    )}

                    {!loading && (
                        <div className="review-stats" role="group" aria-label="Summary">
                            <Stat value={queue.length} label="waiting on you" tone="accent" />
                            <Stat value={yourPrs} label={`of yours need${yourPrs === 1 ? 's' : ''} action`} />
                            {oldest && <Stat value={formatAge(oldest)} label="oldest waiting" tone={oldestTone === 'muted' ? undefined : oldestTone} />}
                            <Stat value={failing} label="failing checks" tone="danger" />
                        </div>
                    )}

                    {shownWaiting.length > 0 && (
                        <section className="review-home-section" aria-label="Waiting on you">
                            <h3 className="review-eyebrow">
                                Waiting on you
                                <span className="header-spacer" />
                                <span className="review-eyebrow-meta">{pluralize(shownWaiting.length, 'repository', 'repositories')}</span>
                            </h3>
                            <div className="review-repo-cards">
                                {shownWaiting.map(({ id, summary }) => (
                                    <button
                                        key={id}
                                        className="review-repo-card"
                                        data-nav-item
                                        data-repo={id.toLowerCase()}
                                        aria-label={`${label(id)}: ${summary.toReview} to review, ${summary.reReview} to review again, ${summary.yourPrs} of your pull requests`}
                                        onClick={() => onSelect(id)}
                                    >
                                        <span className="review-repo-card-head">
                                            <span className="review-repo-card-name">
                                                <RepoName id={id} />
                                                <span className="review-repo-meta">
                                                    <Dotted
                                                        parts={[summary.lastActivity && `Active ${timeAgo(summary.lastActivity)}`, `${summary.openCount} open`]}
                                                    />
                                                </span>
                                            </span>
                                            <RepoChecks summary={summary} />
                                        </span>
                                        <span className="review-repo-card-counts">
                                            <CardCount label="To review" value={summary.toReview} tone="accent" />
                                            <CardCount label="Re-review" value={summary.reReview} />
                                            <CardCount label="Your PRs" value={summary.yourPrs} />
                                            {summary.oldest && (
                                                <span className="review-card-count review-card-oldest">
                                                    <span>Oldest</span>
                                                    <Age className="review-card-count-value" date={summary.oldest} />
                                                </span>
                                            )}
                                        </span>
                                    </button>
                                ))}
                            </div>
                        </section>
                    )}

                    {(shownGroups.length > 0 || words.length === 0) && !loading && (
                        <section className="review-home-section" aria-label="PR groups">
                            <h3 className="review-eyebrow">
                                PR groups
                                <span className="header-spacer" />
                                <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={onNewGroup}>
                                    New group
                                </Button>
                            </h3>
                            {shownGroups.length === 0 ? (
                                <p className="review-waiting-note">
                                    Put pull requests that belong together in a group. An agent then reviews them together, also across repositories.
                                </p>
                            ) : (
                                <div className="review-card">
                                    {shownGroups.map(group => (
                                        <button key={group.id} className="review-home-group-row" data-nav-item onClick={() => onOpenGroup(group.id)}>
                                            <span className="review-group-name">{group.name}</span>
                                            <span className="review-group-count">{pluralize(group.pullRequests.length, 'PR')}</span>
                                            <span className="review-group-repos">{groupRepos(group)}</span>
                                            <span className="review-group-reviewed">
                                                {group.lastReview ? `Reviewed ${formatAgo(new Date(group.lastReview.at).toISOString())}` : 'Not reviewed'}
                                            </span>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </section>
                    )}

                    {(shownIdle.length > 0 || (!all && !!state.catalog)) && (
                        <section className="review-home-section" aria-label="Nothing waiting">
                            <h3 className="review-eyebrow">
                                Nothing waiting <Count value={shownIdle.length} />
                                <span className="header-spacer" />
                                {!all && state.catalog && (
                                    <Button variant="link" onClick={() => setMode('all')}>
                                        Show all {pluralize(state.catalog.length, 'repository', 'repositories')}
                                    </Button>
                                )}
                            </h3>
                            <div className="review-repo-chips">
                                {shownIdle.map(row => (
                                    <button
                                        key={row.id}
                                        className="review-repo-chip"
                                        data-nav-item
                                        data-repo={row.id.toLowerCase()}
                                        title={row.meta ? `${label(row.id)}: ${row.meta}` : label(row.id)}
                                        onClick={() => onSelect(row.id)}
                                    >
                                        {parseRepoId(row.id).name}
                                        {!!row.open && <span className="review-repo-chip-count">{row.open} open</span>}
                                    </button>
                                ))}
                            </div>
                        </section>
                    )}

                    {anyLoaded && words.length > 0 && shownWaiting.length === 0 && shownIdle.length === 0 && shownGroups.length === 0 && (
                        <div className="panel-message">No repositories match the filter.</div>
                    )}
                </div>
            </div>

            <KeyLegend
                items={[
                    { keys: ['j', 'k'], label: 'move' },
                    { keys: ['↵'], label: 'open' },
                    { keys: ['/'], label: 'filter' },
                    { keys: ['r'], label: 'start review queue' }
                ]}
            />
        </div>
    );
}
