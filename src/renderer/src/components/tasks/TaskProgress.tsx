import { useMemo, type ReactNode } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Bot, Check, Unlink } from 'lucide-react';
import { ciStateOf, type CiState } from '@shared/agent-overview';
import { worktreeAgentState } from '@shared/agents';
import type { Factory } from '@shared/factories';
import type { BranchSummary, PullRequest, RepoRef } from '@shared/github';
import { parsePullRequestLink } from '@shared/pr-groups';
import type { Task } from '@shared/tasks';
import {
    factoryLine,
    taskProgress,
    type LaneFacts,
    type LaneProgress,
    type ProgressStep,
    type StepState,
    type TaskProgress as Progress
} from '@shared/task-progress';
import { linkKey, pullRequestsOfTask, type TaskPullRequest } from '@shared/task-pull-requests';
import type { TerminalSession } from '@shared/terminal';
import type { Worktree } from '@shared/worktrees';
import { useNavigation } from '../../app/navigation';
import { unlinkPullRequest, usePullRequestLinks, useStatsBackfill } from '../../app/task-links';
import { useAutomationList } from '../../automations/automation-queries';
import { checksQuery } from '../../github/ci-queries';
import { branchSummariesKey, branchSummariesQuery, useBranchStatus } from '../../github/use-branch-status';
import { countChecks, useCheckCounts, type CheckCounts } from '../../github/use-check-counts';
import { pullRequestQuery } from '../../github/review-store';
import { useAgentSessions } from '../../terminal/agent-state-store';
import { errorText } from '../../util';
import { Button, Card, CardBody, CardHeader, Chip, cx, IconButton, SkeletonRows, type ChipTone } from '../ui';

/** The data of the app that the progress needs. */
export interface ProgressSources {
    sessions: TerminalSession[];
    /** The worktrees of each repository of the active project. */
    worktreesByRepo: Record<string, Worktree[]>;
}

interface Props {
    task: Task;
    connectionId: string;
    pluginId: string;
    /** The worktree of the task, when it has one. */
    worktreePath?: string;
    sources: ProgressSources;
    /** The repositories of all projects. The factory map uses them to find automations that cannot run. */
    knownRepos: readonly string[];
    /** Shows an error of an action, for example a failed unlink. */
    onError(message: string): void;
}

/** The time between two loads of the checks of a linked pull request while a check runs. */
const CHECKS_POLL_MS = 15_000;

const STATE_CHIPS: Record<StepState, { tone: ChipTone; text: string }> = {
    done: { tone: 'success', text: 'Done' },
    working: { tone: 'pending', text: 'In progress' },
    waiting: { tone: 'info', text: 'Waiting' },
    blocked: { tone: 'danger', text: 'Blocked' },
    todo: { tone: 'neutral', text: 'Not started' }
};

/** The CI state from the counts of the checks of a commit. */
function ciOfCounts(counts: CheckCounts): CiState {
    if (counts.total === 0) return 'none';
    if (counts.failed > 0) return 'failed';
    return counts.running > 0 ? 'running' : 'passed';
}

/** The fields of a pull request that the progress uses. */
function progressFields(pr: PullRequest): LaneFacts['pullRequest'] {
    return { state: pr.state, isDraft: pr.isDraft, mergeable: pr.mergeable, reviewDecision: pr.reviewDecision, autoMerge: !!pr.autoMerge };
}

/** One pull request of the task: the pull request of the worktree, or a link. */
interface LaneSource {
    repo: RepoRef;
    number: number;
    url: string;
    /** The link in the store. Undefined for the pull request of the worktree before its link exists. */
    link?: TaskPullRequest;
}

function sameRef(a: { repo: RepoRef; number: number }, b: { repo: RepoRef; number: number }): boolean {
    return a.number === b.number && `${a.repo.owner}/${a.repo.name}`.toLowerCase() === `${b.repo.owner}/${b.repo.name}`.toLowerCase();
}

/**
 * The progress of a task, as a delivery tracker: one node for each station of the factory line. Each linked pull
 * request has a lane, and the track follows the lane that is furthest behind. Without a worktree and without a linked
 * pull request, the card does not show. `shipwarden task progress` and the MCP tool task_progress give the same data.
 */
export function TaskProgress({ task, connectionId, pluginId, worktreePath, sources, knownRepos, onError }: Props) {
    // Work from before the links existed gets its links from the stats log.
    useStatsBackfill(task, connectionId, pluginId);
    const client = useQueryClient();
    const nav = useNavigation();
    const sessions = useAgentSessions(sources.sessions);
    const agentState = worktreePath
        ? worktreeAgentState(sessions.filter(session => session.worktreePath === worktreePath).map(session => session.agentState))
        : undefined;
    const [repo, worktree] = useMemo(() => {
        if (!worktreePath) return [undefined, undefined] as const;
        for (const [repoPath, list] of Object.entries(sources.worktreesByRepo)) {
            const found = list.find(item => item.path === worktreePath);
            if (found) return [repoPath, found] as const;
        }
        return [undefined, undefined] as const;
    }, [sources.worktreesByRepo, worktreePath]);

    // The worktree view loads the same status, so the cache often has it.
    const status = useBranchStatus(worktreePath, !!worktreePath).status;
    // The sidebar loads the summaries of the active project on a timer. This view only reads the cache.
    const summaries = useQuery({ ...branchSummariesQuery(repo ?? ''), enabled: !!repo, refetchInterval: false }).data;
    const { state: linkState, loaded: linksLoaded } = usePullRequestLinks();
    const links = useMemo(() => pullRequestsOfTask(linkState, connectionId, task), [linkState, connectionId, task]);
    const { list } = useAutomationList();

    const own = status?.pullRequest ?? null;
    const ownRef = own ? parsePullRequestLink(own.url) : undefined;
    const branch = status?.branch ?? worktree?.branch;
    // The summaries have only the open pull requests of the repositories of the active project. When they do not give
    // the CI state, the checks of the head commit load. The Checks panel of the worktree uses the same cache.
    const ownCiFromSummary = branch ? ciStateOf(summaries?.[branch]?.checks) : undefined;
    const ownCounts = useCheckCounts(worktreePath ?? '', own?.state === 'OPEN' && !ownCiFromSummary && worktreePath ? status?.sha : undefined);

    // The pull request of the worktree first, then the links, the oldest first.
    const lanes: LaneSource[] = [];
    if (own && ownRef) lanes.push({ repo: ownRef.repo, number: own.number, url: own.url, link: links.find(link => sameRef(link.pullRequest, ownRef)) });
    for (const link of links) {
        if (!lanes.some(lane => sameRef(lane, link.pullRequest))) lanes.push({ ...link.pullRequest, link });
    }
    const others = lanes.filter(lane => !(ownRef && sameRef(lane, ownRef)));
    const details = useQueries({ queries: others.map(lane => pullRequestQuery(lane.repo, lane.number)) });
    // The CI state of a linked pull request comes from the cached summaries of its repository, else from its checks.
    const otherSummaries = others.map(lane =>
        lane.link?.repo ? client.getQueryData<Record<string, BranchSummary>>(branchSummariesKey(lane.link.repo)) : undefined
    );
    const otherChecks = useQueries({
        queries: others.map((lane, index) => {
            const pr = details[index]?.data;
            const fromSummary = pr ? ciStateOf(otherSummaries[index]?.[pr.headRefName]?.checks) : undefined;
            return {
                ...checksQuery(lane.repo, pr?.state === 'OPEN' && !fromSummary ? pr.headRefOid : undefined, CHECKS_POLL_MS),
                select: countChecks
            };
        })
    });

    const factoryRepo = repo ?? links.find(link => link.repo)?.repo;
    const line = useMemo(() => factoryLine(factoryRepo, list.factories, list.automations, knownRepos), [factoryRepo, list, knownRepos]);

    if (!linksLoaded || (worktreePath && status === undefined)) {
        return worktreePath ? <SkeletonRows count={1} dot={false} label="Loading the progress" /> : null;
    }
    if (!worktreePath && lanes.length === 0) return null;

    const facts: LaneFacts[] = lanes.map(lane => {
        const label = `${lane.repo.name}#${lane.number}`;
        if (own && ownRef && sameRef(lane, ownRef)) {
            return {
                label,
                url: own.url,
                pullRequest: progressFields(own),
                ci: ownCiFromSummary ?? (ownCounts ? ciOfCounts(ownCounts) : undefined)
            };
        }
        const index = others.indexOf(lane);
        const pr = details[index]?.data;
        if (!pr) return { label, url: lane.url };
        const counts = otherChecks[index]?.data;
        return {
            label,
            url: pr.url,
            pullRequest: progressFields(pr),
            ci: ciStateOf(otherSummaries[index]?.[pr.headRefName]?.checks) ?? (counts ? ciOfCounts(counts) : undefined)
        };
    });
    const progress = taskProgress({
        hasWorktree: !!worktreePath,
        agentState,
        worktreeHasPullRequest: !!own,
        lanes: facts,
        taskClosed: task.status.category === 'done' || task.status.category === 'canceled',
        automated: line.automated
    });

    const unlink = (link: TaskPullRequest) => {
        unlinkPullRequest(client, linkKey(link.task, link.pullRequest)).catch(err => onError(errorText(err)));
    };
    return (
        <ProgressCard progress={progress} factory={line.factory}>
            {progress.lanes.length > 0 && (
                <ul className="task-lanes" aria-label="Pull requests of the task">
                    {progress.lanes.map((lane, index) => {
                        const source = lanes[index];
                        const link = source.link;
                        return (
                            <LaneRow
                                key={lane.label}
                                lane={lane}
                                showSteps={progress.lanes.length > 1}
                                factoryName={line.factory?.name}
                                onOpen={nav ? () => nav.openPullRequest({ repo: source.repo, number: source.number }) : undefined}
                                onUnlink={link ? () => unlink(link) : undefined}
                            />
                        );
                    })}
                </ul>
            )}
        </ProgressCard>
    );
}

interface LaneProps {
    lane: LaneProgress;
    /** Shows the four steps of the lane. A task with one pull request has them on the main track. */
    showSteps: boolean;
    factoryName?: string;
    onOpen?(): void;
    /** Removes the link. Undefined for the pull request of the worktree before its link exists. */
    onUnlink?(): void;
}

/** One pull request of the task: its name, its state, and its steps. */
function LaneRow({ lane, showSteps, factoryName, onOpen, onUnlink }: LaneProps) {
    const chip = lane.closed ? { tone: 'neutral' as const, text: 'Closed' } : STATE_CHIPS[lane.state];
    return (
        <li className={cx('task-lane', lane.closed && 'closed')}>
            <div className="task-lane-head">
                <Button variant="link" className="task-lane-name" title="Open the pull request in ShipWarden" disabled={!onOpen} onClick={() => onOpen?.()}>
                    {lane.label}
                </Button>
                <Chip tone={chip.tone}>{chip.text}</Chip>
                <span className="task-lane-summary">{lane.summary}</span>
                {onUnlink && (
                    <IconButton
                        size="sm"
                        icon={<Unlink size={13} strokeWidth={1.7} />}
                        label={`Remove the link between the task and ${lane.label}. ShipWarden does not add it again automatically.`}
                        onClick={onUnlink}
                    />
                )}
            </div>
            {showSteps && (
                <ol className="task-track compact" aria-label={`Steps of ${lane.label}`}>
                    {lane.steps.map(step => (
                        <TrackStep key={step.id} step={step} current={step.id === lane.current} factoryName={factoryName} />
                    ))}
                </ol>
            )}
        </li>
    );
}

interface CardProps {
    progress: Progress;
    factory?: Factory;
    children?: ReactNode;
}

/** The card with the progress track. Each step is a node on one line. */
function ProgressCard({ progress, factory, children }: CardProps) {
    const chip = STATE_CHIPS[progress.state];
    return (
        <Card as="section" className="task-card task-progress-card">
            <CardHeader
                title="Progress"
                meta={
                    <>
                        <Chip tone={chip.tone}>{chip.text}</Chip>
                        {factory && (
                            <Chip title="The factory of this repository. A robot marks each step that one of its automations does.">{factory.name}</Chip>
                        )}
                    </>
                }
                description={progress.summary}
            />
            <CardBody>
                <ol className="task-track" aria-label="Progress of the task">
                    {progress.steps.map(step => (
                        <TrackStep key={step.id} step={step} current={step.id === progress.current} factoryName={factory?.name} />
                    ))}
                </ol>
                {children}
            </CardBody>
        </Card>
    );
}

/** One node of a track, with its label. */
function TrackStep({ step, current, factoryName }: { step: ProgressStep; current: boolean; factoryName?: string }) {
    return (
        <li className={cx('task-track-step', step.state, current && 'current')} aria-current={current ? 'step' : undefined}>
            <span className="task-track-node" aria-hidden>
                {step.state === 'done' && <Check size={12} strokeWidth={2.4} />}
                {step.state === 'blocked' && <AlertTriangle size={11} strokeWidth={2.2} />}
            </span>
            <span className="task-track-label">
                {step.label}
                {step.automated && (
                    <span className="task-track-auto" title={`An automation of the factory "${factoryName}" does this step.`}>
                        <Bot size={12} strokeWidth={1.8} aria-label="Automated" />
                    </span>
                )}
            </span>
        </li>
    );
}
