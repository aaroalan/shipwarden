import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, ListFilter, MessageCircle } from 'lucide-react';
import { parseRepoId, repoLabel, type PullRequestSummary, type RepoRef } from '@shared/github';
import { MY_PULL_REQUEST_REASON_LABELS, parsePullRequestTitle, type MyPullRequestReason } from '@shared/dashboard';
import { pluralize } from '@shared/format';
import {
    PULL_REQUEST_SORTS,
    hasUnseenActivity,
    hasPullRequestFilters,
    matchesFilters,
    matchesSearch,
    NO_PULL_REQUEST_FILTERS,
    REVIEW_STATUS_LABELS,
    uniqueLogins,
    reviewActivitySeenKey,
    reviewGroup,
    sortPullRequests,
    type OpenPullRequest,
    type PullRequestFilters,
    type PullRequestSort,
    type ReviewGroup
} from '@shared/review-queue';
import { optionalErrorText, timeAgo } from '../util';
import { focusFirstItem, itemKeys, moveListFocus } from '../keyboard/list-nav';
import { seenStore, useIsSeen } from '../seen-store';
import { snoozeStore, useSnoozeCheck } from '../snooze-store';
import { openPullRequestActivity, snoozeKey, type Snooze } from '@shared/snooze';
import { chooseSnooze, SnoozeButton, snoozedTitle } from './SnoozeButton';
import { overviewKeys, refreshRepo, useRepoEntry } from '../github/review-overview-store';
import {
    Age,
    Button,
    Chip,
    type ChipTone,
    Combobox,
    type ComboboxGroup,
    Count,
    cx,
    FilterField,
    IconButton,
    PageHeader,
    Popover,
    RefreshButton,
    Select,
    SkeletonRows
} from './ui';
import { ChecksIcon, DiffStat, Dotted, KeyLegend, focusedData, useInitialFocus, usePageKeys } from './ReviewParts';
import { useGroups } from '../github/pr-group-store';
import { groupSections, stackParents, stackRows, type SectionRow } from '@shared/review-sections';
import { InlineTip } from './Tips';

export type RepoTab = 'needs' | 'mine' | 'open' | 'merged';

const SORT_KEY = 'shipwarden.reviewSort';

function readSort(): PullRequestSort {
    try {
        const value = localStorage.getItem(SORT_KEY);
        return PULL_REQUEST_SORTS.some(item => item.id === value) ? (value as PullRequestSort) : 'waiting';
    } catch {
        return 'waiting';
    }
}

function writeSort(value: PullRequestSort): void {
    try {
        localStorage.setItem(SORT_KEY, value);
    } catch {
        // The choice stays for this session only.
    }
}

interface Props {
    /** "owner/name". */
    repo: string;
    repoRef: RepoRef;
    /** The repositories for the picker. */
    groups: ComboboxGroup[];
    /** The pull request to focus first, for example the pull request that the user came back from. */
    focusNumber?: number;
    hidden: boolean;
    onSelectRepo(repo: string): void;
    onBack(): void;
    onOpen(number: number): void;
    /** Opens the New worktree dialog on the head branch. Without it, the key does nothing. */
    onCheckout?(pr: { headRefName: string }): void;
    /** Opens the pull request and starts an agent review. */
    onHandToAgent(number: number): void;
    /** Opens the page of a PR group. */
    onOpenGroup(id: string): void;
}

/** The text of the last review of the viewer. */
const REVIEW_TEXT: Record<string, string> = {
    APPROVED: 'You approved',
    CHANGES_REQUESTED: 'You requested changes',
    COMMENTED: 'You commented',
    DISMISSED: 'Your review was dismissed'
};

/** The chip tone of each action on a pull request of the user. */
const REASON_TONES: Record<MyPullRequestReason, ChipTone> = {
    'changes-requested': 'review',
    'ci-failing': 'danger',
    conflicts: 'warning',
    'ready-to-merge': 'success'
};

/** The dot of a row, on the line of its stack. A draft shows a ring. */
function StackDot({ tone, draft, lineUp, lineDown }: { tone: ReviewGroup | 'merged'; draft?: boolean; lineUp?: boolean; lineDown?: boolean }) {
    return (
        <span className={cx('pr-row-rail', lineUp && 'up', lineDown && 'down')} aria-hidden="true">
            <span className={cx('pr-dot', draft ? 'draft' : tone)} />
        </span>
    );
}

function TitleLine({ title }: { title: string }) {
    const parsed = parsePullRequestTitle(title);
    return (
        <span className="pr-row-title">
            {parsed.ticket && <Chip mono>{parsed.ticket}</Chip>}
            <span className="pr-row-title-text">{parsed.ticket ? parsed.text : title}</span>
        </span>
    );
}

/** The comments of a row. Zero comments show nothing. */
function Comments({ count }: { count: number }) {
    return (
        <span className="pr-row-comments" title={count > 0 ? pluralize(count, 'comment') : undefined}>
            {count > 0 && (
                <>
                    <MessageCircle size={14} strokeWidth={1.8} aria-hidden="true" />
                    {count}
                </>
            )}
        </span>
    );
}

function SinceReviewLine({ pr }: { pr: OpenPullRequest }) {
    const review = pr.viewerReview;
    if (!review) return null;
    const since = pr.sinceReview;
    const commits = since?.newCommits;
    const changed = !!review.commitOid && review.commitOid !== pr.headRefOid;
    const newComments = !!pr.lastActivityAt && Date.parse(pr.lastActivityAt) > Date.parse(review.submittedAt);
    return (
        <span className="pr-row-meta">
            <span className={`pr-review-state ${review.state.toLowerCase()}`}>
                {REVIEW_TEXT[review.state] ?? 'You reviewed'} {timeAgo(review.submittedAt)}
            </span>
            {' · '}
            <Dotted
                parts={[
                    commits ? pluralize(commits, 'new commit') : changed ? 'New commits' : 'No new commits',
                    newComments && `new comments ${timeAgo(pr.lastActivityAt!)}`,
                    since && since.threads > 0 && `${since.resolved} of ${since.threads} of your threads resolved`
                ]}
            />
        </span>
    );
}

/**
 * A row of an open pull request. A row is not a button, because it can have a button in it.
 * `onMarkSeen` shows the "Mark as seen" button. The row gets it when the activity after the review of the user shows the pull request.
 * `snoozable` shows the Snooze button. The row gets it when the pull request needs the user. A snoozed row shows the end of the snooze.
 */
function PrRow({
    row,
    group,
    snooze,
    snoozable,
    onOpen,
    onMarkSeen
}: {
    row: SectionRow<OpenPullRequest>;
    group: ReviewGroup;
    snooze?: Snooze;
    snoozable: boolean;
    onOpen(): void;
    onMarkSeen?(): void;
}) {
    const { pr, parent } = row;
    return (
        <div className="pr-row" role="button" tabIndex={0} data-nav-item data-pr={pr.number} onClick={onOpen} onKeyDown={itemKeys(onOpen)}>
            <StackDot tone={group} draft={pr.isDraft} lineUp={row.lineUp} lineDown={row.lineDown} />
            <span className="pr-row-main">
                <TitleLine title={pr.title} />
                <span className="pr-row-meta">
                    <Dotted
                        parts={[
                            `#${pr.number}`,
                            !pr.viewerDidAuthor && (pr.author ?? 'unknown'),
                            <span key="base" title={`${pr.headRefName} → ${pr.baseRefName}`}>
                                {parent ? `on #${parent.number}` : `into ${pr.baseRefName}`}
                            </span>,
                            pr.isDraft && 'draft',
                            `updated ${timeAgo(pr.updatedAt)}`
                        ]}
                    />
                </span>
                {group === 're-review' && (
                    <span className="pr-row-since">
                        <SinceReviewLine pr={pr} />
                        {onMarkSeen && (
                            <Button
                                variant="link"
                                icon={<Check size={12} strokeWidth={2} />}
                                title="Remove the pull request from your review list. It shows again after a new commit or comment."
                                onClick={event => {
                                    event.stopPropagation();
                                    onMarkSeen();
                                }}
                            >
                                Mark as seen
                            </Button>
                        )}
                    </span>
                )}
                {snooze && <span className="pr-row-meta pr-row-snoozed">{snoozedTitle(snooze)}</span>}
                {pr.viewerDidAuthor && pr.actions.length > 0 && (
                    <span className="pr-row-meta">
                        {pr.actions.map(reason => (
                            <Chip key={reason} tone={REASON_TONES[reason]}>
                                {MY_PULL_REQUEST_REASON_LABELS[reason]}
                            </Chip>
                        ))}
                    </span>
                )}
            </span>
            <Comments count={pr.comments} />
            <DiffStat additions={pr.additions} deletions={pr.deletions} title={pluralize(pr.changedFiles, 'changed file')} />
            <ChecksIcon checks={pr.checks} />
            <Age className="pr-row-age" date={pr.createdAt} title={`Opened ${new Date(pr.createdAt).toLocaleString()}`} />
            <span className="pr-row-actions">
                {(snoozable || snooze) && (
                    <SnoozeButton snoozeKey={snoozeKey(pr.url)} name={`#${pr.number}`} activity={openPullRequestActivity(pr)} snooze={snooze} />
                )}
            </span>
        </div>
    );
}

function MergedRow({ pr, onOpen }: { pr: PullRequestSummary; onOpen(): void }) {
    return (
        <button className="pr-row" data-nav-item data-pr={pr.number} onClick={onOpen}>
            <StackDot tone="merged" />
            <span className="pr-row-main">
                <TitleLine title={pr.title} />
                <span className="pr-row-meta">
                    <Dotted parts={[`#${pr.number}`, pr.author ?? 'unknown', `merged ${timeAgo(pr.updatedAt)}`]} />
                </span>
            </span>
            <Comments count={pr.comments} />
            <DiffStat additions={pr.additions} deletions={pr.deletions} />
            <span />
            <span />
            <span />
        </button>
    );
}

/** The header of a section, and its pull requests in a card. */
function Section({
    title,
    meta,
    prs,
    onOpenTitle,
    children
}: {
    /** Undefined shows the card without a header. */
    title?: string;
    meta?: React.ReactNode[];
    prs: { additions: number; deletions: number }[];
    /** Makes the title a link, for example to the page of a PR group. */
    onOpenTitle?(): void;
    children: React.ReactNode;
}) {
    const additions = prs.reduce((sum, pr) => sum + pr.additions, 0);
    const deletions = prs.reduce((sum, pr) => sum + pr.deletions, 0);
    return (
        <section className="review-section" aria-label={title ?? 'Pull requests'}>
            {title && (
                <header className="review-section-head">
                    <h3>
                        {onOpenTitle ? (
                            <button type="button" className="review-section-link" title="Open the PR group" onClick={onOpenTitle}>
                                {title}
                            </button>
                        ) : (
                            title
                        )}
                    </h3>
                    {meta && (
                        <span className="review-section-meta">
                            <Dotted parts={meta} />
                        </span>
                    )}
                    <span className="header-spacer" />
                    {prs.length > 1 && <DiffStat additions={additions} deletions={deletions} />}
                </header>
            )}
            <div className="review-card">{children}</div>
        </section>
    );
}

/** The button that opens the people filters and the review status filter. */
function FiltersButton({
    filters,
    groups,
    onToggle,
    onClear
}: {
    filters: PullRequestFilters;
    groups: Record<'authors' | 'assignees' | 'reviewers' | 'statuses', ComboboxGroup[]>;
    onToggle(key: keyof PullRequestFilters, value: string): void;
    onClear(): void;
}) {
    const [open, setOpen] = useState(false);
    const anchor = useRef<HTMLButtonElement>(null);
    const count = filters.authors.length + filters.assignees.length + filters.reviewers.length + filters.statuses.length;
    const fields: { key: keyof PullRequestFilters; label: string; placeholder: string; search: string; title?: string }[] = [
        { key: 'authors', label: 'Authors', placeholder: 'All authors', search: 'Filter authors' },
        { key: 'assignees', label: 'Assignees', placeholder: 'All assignees', search: 'Filter assignees' },
        {
            key: 'reviewers',
            label: 'Reviewers',
            placeholder: 'All reviewers',
            search: 'Filter reviewers',
            title: 'The requested reviewers and the people who reviewed'
        },
        { key: 'statuses', label: 'Review status', placeholder: 'All review statuses', search: 'Filter review statuses' }
    ];
    return (
        <>
            <Button
                ref={anchor}
                size="lg"
                active={open}
                icon={<ListFilter size={14} strokeWidth={1.8} />}
                aria-expanded={open}
                aria-haspopup="dialog"
                onClick={() => setOpen(value => !value)}
            >
                Filters
                {count > 0 && <Count value={count} />}
            </Button>
            {open && (
                <Popover anchor={anchor} className="review-filters" onClose={() => setOpen(false)}>
                    <div
                        role="dialog"
                        aria-label="Filters"
                        onKeyDown={event => {
                            if (event.key !== 'Escape') return;
                            event.preventDefault();
                            event.stopPropagation();
                            setOpen(false);
                            anchor.current?.focus();
                        }}
                    >
                        {fields.map(field => (
                            <div key={field.key} className="review-filters-field">
                                <span className="field-label">{field.label}</span>
                                <Combobox
                                    value={undefined}
                                    values={filters[field.key]}
                                    groups={groups[field.key]}
                                    placeholder={field.placeholder}
                                    searchPlaceholder={field.search}
                                    title={field.title}
                                    aria-label={field.label}
                                    onChange={value => onToggle(field.key, value)}
                                />
                            </div>
                        ))}
                        <div className="review-filters-footer">
                            <Button variant="link" disabled={count === 0} onClick={onClear}>
                                Clear the filters
                            </Button>
                        </div>
                    </div>
                </Popover>
            )}
        </>
    );
}

/** The tab that the page shows first. It stays for the session, for each repository. */
const savedTabs = new Map<string, RepoTab>();

/**
 * The list page of the Review view: the open pull requests of one repository.
 * The "Needs me" tab splits the pull requests into new reviews and reviews to do again.
 * The data comes from the review overview store, so the page shows at once. The merged list loads on request.
 */
export function ReviewRepoPage({ repo, repoRef, groups, focusNumber, hidden, onSelectRepo, onBack, onOpen, onCheckout, onHandToAgent, onOpenGroup }: Props) {
    const entry = useRepoEntry(repo);
    const { groups: prGroups } = useGroups();
    const data = entry?.data;
    const [query, setQuery] = useState('');
    const [filters, setFilters] = useState<PullRequestFilters>(NO_PULL_REQUEST_FILTERS);
    const filtering = query.trim() !== '' || hasPullRequestFilters(filters);
    const [sort, setSortState] = useState<PullRequestSort>(readSort);
    const [showWaiting, setShowWaiting] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLDivElement>(null);

    const isSeen = useIsSeen();
    const snoozeCheck = useSnoozeCheck();
    const snoozeOf = (pr: OpenPullRequest) => snoozeCheck(snoozeKey(pr.url), openPullRequestActivity(pr));
    const [showSnoozed, setShowSnoozed] = useState(false);
    const prs = useMemo(() => (data?.pullRequests ?? []).filter(pr => matchesSearch(pr, query) && matchesFilters(pr, filters)), [data, query, filters]);
    // A snoozed pull request leaves "Needs me" and goes to the Snoozed list. A snoozed pull request of the user stays in "Mine".
    const byGroup = useMemo(() => {
        const result: Record<ReviewGroup | 'snoozed', OpenPullRequest[]> = { new: [], 're-review': [], waiting: [], mine: [], other: [], snoozed: [] };
        for (const pr of sortPullRequests(prs, sort)) {
            const group = reviewGroup(pr, isSeen);
            const needs = group === 'new' || group === 're-review';
            result[needs && snoozeCheck(snoozeKey(pr.url), openPullRequestActivity(pr)) ? 'snoozed' : group].push(pr);
        }
        return result;
    }, [prs, sort, isSeen, snoozeCheck]);
    const sorted = useMemo(() => sortPullRequests(prs, sort), [prs, sort]);
    // The stacks come from all open pull requests, so a row can show "on #12" also when #12 is in a different list.
    const parents = useMemo(() => stackParents(data?.pullRequests ?? []), [data]);
    const needsCount = byGroup.new.length + byGroup['re-review'].length;

    const [tab, setTabState] = useState<RepoTab | undefined>(() => savedTabs.get(repo.toLowerCase()));
    // Without a saved tab, the page starts on "Needs me" when something needs the user, and on "All open" when not.
    const current: RepoTab = tab ?? (data && needsCount === 0 && byGroup.waiting.length === 0 ? 'open' : 'needs');
    const setTab = (value: RepoTab) => {
        savedTabs.set(repo.toLowerCase(), value);
        setTabState(value);
    };
    useEffect(() => {
        setTabState(savedTabs.get(repo.toLowerCase()));
        setQuery('');
        setFilters(NO_PULL_REQUEST_FILTERS);
        setShowWaiting(false);
        setShowSnoozed(false);
    }, [repo]);

    // The merged list comes from a GitHub search. It loads when the tab shows, after a short pause in typing.
    const [mergedQuery, setMergedQuery] = useState('');
    useEffect(() => {
        const timer = setTimeout(() => setMergedQuery(query.trim()), query ? 350 : 0);
        return () => clearTimeout(timer);
    }, [query]);
    const mergedResult = useQuery({
        queryKey: overviewKeys.merged(repo, mergedQuery),
        queryFn: (): Promise<PullRequestSummary[]> => window.shipwarden.github.pullRequests(repoRef, 'merged', mergedQuery),
        enabled: current === 'merged',
        // The last list stays while the list of a new search text loads.
        placeholderData: keepPreviousData
    });
    const merged = useMemo(() => mergedResult.data?.filter(pr => matchesFilters(pr, filters)), [mergedResult.data, filters]);
    const mergedError = optionalErrorText(mergedResult.error);

    // Each people filter lists the people of the loaded PRs. A selected person stays in the list also when no loaded PR has that person.
    const peopleGroups = useMemo(() => {
        const loaded = [...(data?.pullRequests ?? []), ...(mergedResult.data ?? [])];
        const group = (logins: string[][]): ComboboxGroup[] => [{ label: '', items: uniqueLogins(logins).map(login => ({ value: login, label: login })) }];
        return {
            authors: group([loaded.flatMap(pr => (pr.author ? [pr.author] : [])), filters.authors]),
            assignees: group([loaded.flatMap(pr => pr.assignees), filters.assignees]),
            reviewers: group([loaded.flatMap(pr => pr.reviewers), filters.reviewers])
        };
    }, [data, mergedResult.data, filters]);
    const statusGroups: ComboboxGroup[] = [{ label: '', items: Object.entries(REVIEW_STATUS_LABELS).map(([value, label]) => ({ value, label })) }];
    /** Adds the value to the filter, or removes it when the filter has it. */
    const toggleFilter = (key: keyof PullRequestFilters, value: string) =>
        setFilters(current => {
            const values: string[] = current[key];
            return { ...current, [key]: values.includes(value) ? values.filter(item => item !== value) : [...values, value] };
        });
    const noMatch = (
        <>
            No pull requests match the filters.{' '}
            {hasPullRequestFilters(filters) && (
                <Button variant="link" onClick={() => setFilters(NO_PULL_REQUEST_FILTERS)}>
                    Clear the filters
                </Button>
            )}
        </>
    );

    const setSort = (value: PullRequestSort) => {
        setSortState(value);
        writeSort(value);
    };

    const focusedPr = () => {
        const value = focusedData('pr');
        return value ? data?.pullRequests.find(pr => pr.number === Number(value)) : undefined;
    };
    usePageKeys(
        rootRef,
        listRef,
        {
            Escape: onBack,
            c: () => {
                const pr = focusedPr();
                if (pr && onCheckout) onCheckout(pr);
            },
            a: () => {
                const pr = focusedPr();
                if (pr) onHandToAgent(pr.number);
            },
            s: () => {
                const pr = focusedPr();
                const row = pr && listRef.current?.querySelector(`[data-pr="${pr.number}"]`);
                if (!pr || !row || !snoozable(pr)) return;
                if (snoozeOf(pr)) snoozeStore.set(snoozeKey(pr.url), null);
                else void chooseSnooze(row, snoozeKey(pr.url), openPullRequestActivity(pr));
            }
        },
        !hidden
    );
    useInitialFocus(listRef, focusNumber ? `[data-pr="${focusNumber}"]` : undefined, !!data && !hidden);

    const tabs: { id: RepoTab; label: string; count?: number }[] = [
        { id: 'needs', label: 'Needs me', count: needsCount },
        { id: 'mine', label: 'Mine', count: byGroup.mine.length },
        { id: 'open', label: 'All open', count: data ? (filtering ? prs.length : data.openCount) : undefined },
        { id: 'merged', label: 'Recently merged' }
    ];

    /** True when the pull request needs the user, so the user can snooze it. */
    function snoozable(pr: OpenPullRequest): boolean {
        const group = reviewGroup(pr, isSeen);
        return group === 'new' || group === 're-review' || (group === 'mine' && pr.actions.length > 0);
    }
    const rows = (list: SectionRow<OpenPullRequest>[]) =>
        list.map(row => {
            const pr = row.pr;
            const group = reviewGroup(pr, isSeen);
            // A request from GitHub stays until the user reviews. Only the activity after a review can be marked as seen.
            const seenable = group === 're-review' && !pr.reviewRequested && hasUnseenActivity(pr, isSeen);
            return (
                <PrRow
                    key={pr.number}
                    row={row}
                    group={group}
                    snooze={snoozable(pr) ? snoozeOf(pr) : undefined}
                    snoozable={snoozable(pr)}
                    onOpen={() => onOpen(pr.number)}
                    onMarkSeen={seenable ? () => seenStore.mark([reviewActivitySeenKey(pr)]) : undefined}
                />
            );
        });
    /** A section of the "Needs me" tab. */
    const section = (title: string, list: OpenPullRequest[], note?: string) =>
        list.length > 0 && (
            <Section title={title} meta={[pluralize(list.length, 'PR'), note]} prs={list}>
                {rows(stackRows(list, parents))}
            </Section>
        );
    /** The pull requests in sections by PR group. Without a group, the list has no section header. */
    const grouped = (list: OpenPullRequest[]) => {
        const sections = groupSections(list, prGroups, repoRef, parents);
        const headers = sections.some(item => item.group);
        return sections.map(item => {
            const prsOf = item.rows.map(row => row.pr);
            const drafts = prsOf.every(pr => pr.isDraft);
            return (
                <Section
                    key={item.group?.id ?? ''}
                    title={headers ? (item.group?.name ?? 'Not in a group') : undefined}
                    meta={item.group ? [pluralize(prsOf.length, drafts ? 'draft' : 'PR'), item.rows.some(row => row.lineUp) && 'stacked'] : undefined}
                    prs={prsOf}
                    onOpenTitle={item.group ? () => onOpenGroup(item.group!.id) : undefined}
                >
                    {rows(item.rows)}
                </Section>
            );
        });
    };

    return (
        <div className="review-repo-page" ref={rootRef} hidden={hidden}>
            <PageHeader
                className="review-repo-header"
                leading={<IconButton size="lg" icon={<ArrowLeft size={16} strokeWidth={1.7} />} label="All repositories (Esc)" onClick={onBack} />}
                title={
                    <Combobox
                        className="review-repo-select"
                        variant="title"
                        size="lg"
                        value={repo}
                        groups={groups}
                        placeholder={repoLabel(parseRepoId(repo))}
                        searchPlaceholder="Filter repositories"
                        title="Repository"
                        aria-label="Repository"
                        onChange={onSelectRepo}
                    />
                }
                filter={
                    <FilterField
                        value={query}
                        placeholder="Filter pull requests"
                        onChange={setQuery}
                        onKeyDown={event => {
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
                    <>
                        <FiltersButton
                            filters={filters}
                            groups={{ ...peopleGroups, statuses: statusGroups }}
                            onToggle={toggleFilter}
                            onClear={() => setFilters(NO_PULL_REQUEST_FILTERS)}
                        />
                        <Select
                            size="lg"
                            value={sort}
                            title="Sort"
                            aria-label="Sort"
                            options={PULL_REQUEST_SORTS.map(item => ({ value: item.id, label: item.label }))}
                            onChange={setSort}
                        />
                        <RefreshButton size="lg" refreshing={entry?.loading} onRefresh={() => refreshRepo(repo)} />
                    </>
                }
            />

            <div className="review-tabs" role="tablist" aria-label="Pull requests">
                {tabs.map(item => (
                    <button
                        key={item.id}
                        role="tab"
                        aria-selected={current === item.id}
                        className={current === item.id ? 'selected' : ''}
                        onClick={() => setTab(item.id)}
                    >
                        {item.label}
                        {item.count !== undefined && <Count value={item.count} tone={item.id === 'needs' && item.count > 0 ? 'accent' : 'neutral'} />}
                    </button>
                ))}
            </div>

            <div className="review-list" ref={listRef} onKeyDown={moveListFocus}>
                <div className="review-column">
                    <InlineTip id="review" />
                    {entry?.error && <div className="form-error task-list-error">{entry.error}</div>}
                    {!data && !entry?.error && current !== 'merged' && <SkeletonRows label="Loading pull requests" />}

                    {data && current === 'needs' && (
                        <>
                            {section('New to you', byGroup.new)}
                            {section('Re-review', byGroup['re-review'], 'updated since your review')}
                            {needsCount === 0 && <div className="panel-message">{filtering ? noMatch : 'Nothing in this repository needs your review.'}</div>}
                            {byGroup.waiting.length > 0 &&
                                (showWaiting ? (
                                    section('Waiting on authors', byGroup.waiting)
                                ) : (
                                    <p className="review-waiting-note">
                                        Waiting on authors: {pluralize(byGroup.waiting.length, 'PR')} you reviewed with no new activity, or with activity that
                                        you marked as seen ·{' '}
                                        <Button variant="link" onClick={() => setShowWaiting(true)}>
                                            show
                                        </Button>
                                    </p>
                                ))}
                            {byGroup.snoozed.length > 0 &&
                                (showSnoozed ? (
                                    section('Snoozed', byGroup.snoozed)
                                ) : (
                                    <p className="review-waiting-note">
                                        Snoozed: {pluralize(byGroup.snoozed.length, 'PR')} that show again after a set time or after new activity ·{' '}
                                        <Button variant="link" onClick={() => setShowSnoozed(true)}>
                                            show
                                        </Button>
                                    </p>
                                ))}
                        </>
                    )}
                    {data &&
                        current === 'mine' &&
                        (byGroup.mine.length ? (
                            grouped(byGroup.mine)
                        ) : (
                            <div className="panel-message">{filtering ? noMatch : 'You have no open pull requests in this repository.'}</div>
                        ))}
                    {data &&
                        current === 'open' &&
                        (sorted.length ? grouped(sorted) : <div className="panel-message">{filtering ? noMatch : 'No open pull requests.'}</div>)}
                    {data && current === 'open' && data.openCount > data.pullRequests.length && !filtering && (
                        <p className="review-waiting-note">
                            The list shows the {data.pullRequests.length} most recently updated of {data.openCount} open pull requests.
                        </p>
                    )}
                    {current === 'merged' && (
                        <>
                            {mergedError && <div className="form-error task-list-error">{mergedError}</div>}
                            {!merged && !mergedError && <SkeletonRows label="Loading pull requests" />}
                            {merged?.length === 0 && (
                                <div className="panel-message">{hasPullRequestFilters(filters) ? noMatch : 'No merged pull requests.'}</div>
                            )}
                            {!!merged?.length && (
                                <Section prs={merged}>
                                    {merged.map(pr => (
                                        <MergedRow key={pr.number} pr={pr} onOpen={() => onOpen(pr.number)} />
                                    ))}
                                </Section>
                            )}
                        </>
                    )}
                </div>
            </div>

            <KeyLegend
                items={[
                    { keys: ['j', 'k'], label: 'move' },
                    { keys: ['↵'], label: 'open' },
                    ...(onCheckout ? [{ keys: ['c'], label: 'checkout worktree' }] : []),
                    { keys: ['a'], label: 'hand to agent' },
                    { keys: ['s'], label: 'snooze' },
                    { keys: ['esc'], label: 'back' }
                ]}
            />
        </div>
    );
}
