import type { CiState } from './agent-overview';
import type { AgentState } from './agents';
import type { Automation } from './automations';
import { factoryMap, STATIONS, type StationId } from './blueprints';
import { automationsOf, factoryOfRepo, type Factory } from './factories';
import type { PullRequest } from './github';

/**
 * The progress of a task on the line of a factory: one step for each station, from the worktree to the cleanup.
 *
 * A task can have many pull requests (see `src/shared/task-pull-requests.ts`). Each pull request has a lane with the
 * steps Pull request, CI, Review, and Merge. The track of the task follows the lane that is furthest behind, because
 * the task is done only when all its pull requests are merged. A closed pull request does not hold the task back, when
 * another pull request is still open or merged.
 *
 * The task view shows it as a track, and `shipwarden task progress` and the MCP tool task_progress give it as data. A
 * task without a factory has the same steps. Its factory only tells which steps an automation does.
 *
 * The functions of this module use no Electron API and no browser API. The main process and the page both use them.
 */

/**
 * The state of one step.
 * - done: the step is complete.
 * - working: the step is in progress, and nobody must do something. For example, the agent is working.
 * - waiting: the step waits for a person. For example, the pull request waits for a review.
 * - blocked: the step has a problem. For example, a check failed.
 * - todo: the step did not start.
 */
export type StepState = 'done' | 'working' | 'waiting' | 'blocked' | 'todo';

/** The stations of a pull request lane, in order. */
export const LANE_STATIONS: readonly StationId[] = ['pullRequest', 'ci', 'review', 'merge'];

/** The pull request fields that the progress uses. */
export type ProgressPullRequest = Pick<PullRequest, 'state' | 'isDraft' | 'mergeable' | 'reviewDecision'> & {
    /** True when auto-merge is on. */
    autoMerge?: boolean;
};

/** One pull request of the task. */
export interface LaneFacts {
    /** A short name of the pull request, for example "api#12". */
    label: string;
    url?: string;
    /** The state of the pull request. Undefined while it loads. */
    pullRequest?: ProgressPullRequest;
    /** The CI state of the pull request. Undefined when it is not known. */
    ci?: CiState;
}

export interface ProgressFacts {
    /** True when the task has a worktree. */
    hasWorktree: boolean;
    /** The state of the agents of the worktree (see `worktreeAgentState`). Undefined when no agent runs. */
    agentState?: AgentState;
    /**
     * True when the branch of the worktree has a pull request. While it has none, a working agent keeps the task on the
     * build step, also when another repository has a pull request.
     */
    worktreeHasPullRequest: boolean;
    /** The pull requests of the task. */
    lanes: readonly LaneFacts[];
    /** True when the status of the task is in the "done" or "canceled" category. */
    taskClosed: boolean;
    /** The stations where an automation of the factory is on. Empty for a task without a factory. */
    automated?: ReadonlySet<StationId>;
}

export interface ProgressStep {
    id: StationId;
    label: string;
    state: StepState;
    /** True when an automation of the factory does this step. */
    automated: boolean;
}

export interface LaneProgress {
    label: string;
    url?: string;
    /** The steps Pull request, CI, Review, and Merge. */
    steps: ProgressStep[];
    /** The first step that is not done. Undefined when the pull request is merged. */
    current?: StationId;
    /** The state of the current step, or "done" when the pull request is merged. */
    state: StepState;
    /** One sentence about the current step. */
    summary: string;
    /** True when the pull request is closed without a merge. */
    closed: boolean;
}

export interface TaskProgress {
    /** The seven steps of the task. */
    steps: ProgressStep[];
    /** The first step that is not done. Undefined when all steps are done. */
    current?: StationId;
    /** The state of the current step, or "done" when all steps are done. */
    state: StepState;
    /** One sentence about the current step. */
    summary: string;
    /** One lane for each pull request, in the order of the facts. */
    lanes: LaneProgress[];
}

/** The state of one step and its sentence, without the steps before it. */
interface StepResult {
    state: StepState;
    summary: string;
}

const DONE: StepResult = { state: 'done', summary: '' };

function agentStep(agentState: AgentState | undefined): StepResult {
    switch (agentState) {
        case 'starting':
            return { state: 'working', summary: 'The agent is starting.' };
        case 'working':
            return { state: 'working', summary: 'The agent is working.' };
        case 'waiting':
            return { state: 'waiting', summary: 'The agent is waiting for your answer.' };
        case 'idle':
            return { state: 'waiting', summary: 'The agent finished its turn and is waiting for a prompt.' };
        case 'done':
        case 'exited':
            return DONE;
        case undefined:
            return { state: 'waiting', summary: 'No agent is running in the worktree.' };
    }
}

function buildStep(facts: ProgressFacts): StepResult {
    const busy = facts.agentState === 'starting' || facts.agentState === 'working' || facts.agentState === 'waiting';
    if (facts.hasWorktree && !facts.worktreeHasPullRequest && busy) return agentStep(facts.agentState);
    if (facts.lanes.length > 0) return DONE;
    if (!facts.hasWorktree) return { state: 'waiting', summary: 'The task has no worktree and no pull request.' };
    return agentStep(facts.agentState);
}

function pullRequestStep({ pullRequest }: LaneFacts): StepResult {
    if (!pullRequest) return { state: 'working', summary: 'Loading the pull request.' };
    if (pullRequest.state === 'CLOSED') return { state: 'blocked', summary: 'The pull request is closed without a merge.' };
    if (pullRequest.state === 'OPEN' && pullRequest.isDraft) return { state: 'waiting', summary: 'The pull request is a draft.' };
    return DONE;
}

function ciStep({ pullRequest, ci }: LaneFacts): StepResult {
    if (pullRequest?.state === 'MERGED') return DONE;
    switch (ci) {
        case 'passed':
        case 'none':
            return DONE;
        case 'running':
            return { state: 'working', summary: 'The checks are running.' };
        case 'failed':
            return { state: 'blocked', summary: 'One or more checks failed.' };
        case undefined:
            return { state: 'working', summary: 'Waiting for the checks.' };
    }
}

function reviewStep({ pullRequest }: LaneFacts): StepResult {
    if (pullRequest?.state === 'MERGED') return DONE;
    switch (pullRequest?.reviewDecision) {
        case 'REVIEW_REQUIRED':
            return { state: 'waiting', summary: 'The pull request is waiting for a review.' };
        case 'CHANGES_REQUESTED':
            return { state: 'blocked', summary: 'A reviewer requested changes.' };
        default:
            // APPROVED, or null: the repository needs no review.
            return DONE;
    }
}

function mergeStep({ pullRequest }: LaneFacts): StepResult {
    if (pullRequest?.state === 'MERGED') return DONE;
    if (pullRequest?.mergeable === 'CONFLICTING') return { state: 'blocked', summary: 'The pull request has merge conflicts.' };
    if (pullRequest?.autoMerge) return { state: 'working', summary: 'Auto-merge is on. The pull request merges when it is ready.' };
    return { state: 'waiting', summary: 'The pull request is ready to merge.' };
}

const LANE_RULES: Record<string, (lane: LaneFacts) => StepResult> = {
    pullRequest: pullRequestStep,
    ci: ciStep,
    review: reviewStep,
    merge: mergeStep
};

const LABELS = new Map(STATIONS.map(station => [station.id, station.label]));

/**
 * Makes steps from rules in order. The steps before the first step that is not done are done. The steps after it are
 * "todo", also when their own facts are complete. Thus the track has one current step, as a delivery tracker.
 */
function stepsOf(ids: readonly StationId[], rule: (id: StationId) => StepResult, automated: ReadonlySet<StationId> | undefined) {
    let current: { id: StationId; result: StepResult } | undefined;
    const steps = ids.map((id): ProgressStep => {
        const base = { id, label: LABELS.get(id) ?? id, automated: automated?.has(id) ?? false };
        if (current) return { ...base, state: 'todo' };
        const result = rule(id);
        if (result.state !== 'done') current = { id, result };
        return { ...base, state: result.state };
    });
    return { steps, current };
}

function laneProgress(lane: LaneFacts, automated: ReadonlySet<StationId> | undefined): LaneProgress {
    const { steps, current } = stepsOf(LANE_STATIONS, id => LANE_RULES[id](lane), automated);
    const closed = lane.pullRequest?.state === 'CLOSED';
    const base = { label: lane.label, ...(lane.url ? { url: lane.url } : {}), steps, closed };
    if (!current) return { ...base, state: 'done', summary: 'The pull request is merged.' };
    return { ...base, current: current.id, state: current.result.state, summary: current.result.summary };
}

const STATE_WEIGHT: Record<StepState, number> = { blocked: 0, waiting: 1, working: 2, todo: 3, done: 4 };

/**
 * The lane that the task follows: the lane with the earliest current step. On a tie, the worse state wins. A closed
 * lane counts only when all lanes are closed.
 */
function slowestLane(lanes: readonly LaneProgress[]): LaneProgress | undefined {
    const open = lanes.filter(lane => !lane.closed);
    const pool = open.length > 0 ? open : lanes;
    const position = (lane: LaneProgress) => (lane.current ? LANE_STATIONS.indexOf(lane.current) : LANE_STATIONS.length);
    return [...pool].sort((a, b) => position(a) - position(b) || STATE_WEIGHT[a.state] - STATE_WEIGHT[b.state])[0];
}

/** Returns the progress of a task: the seven steps of the task, and one lane for each pull request. */
export function taskProgress(facts: ProgressFacts): TaskProgress {
    const lanes = facts.lanes.map(lane => laneProgress(lane, facts.automated));
    const slowest = slowestLane(lanes);
    const many = lanes.length > 1;
    const cleanup = (): StepResult =>
        facts.taskClosed
            ? DONE
            : {
                  state: 'waiting',
                  summary: many ? 'All pull requests are merged. The task is still open.' : 'The pull request is merged. The task is still open.'
              };
    const rule = (id: StationId): StepResult => {
        if (id === 'intake') return facts.hasWorktree || lanes.length > 0 ? DONE : { state: 'waiting', summary: 'The task has no worktree.' };
        if (id === 'build') return buildStep(facts);
        if (id === 'cleanup') return cleanup();
        const step = slowest?.steps.find(item => item.id === id);
        if (!slowest || !step) return { state: 'waiting', summary: 'The task has no pull request.' };
        if (step.state === 'done') return DONE;
        return { state: step.state, summary: many ? `${slowest.label}: ${slowest.summary}` : slowest.summary };
    };
    const { steps, current } = stepsOf(
        STATIONS.map(station => station.id),
        rule,
        facts.automated
    );
    if (!current) return { steps, state: 'done', summary: 'The work is merged, and the task is closed.', lanes };
    return { steps, current: current.id, state: current.result.state, summary: current.result.summary, lanes };
}

/**
 * The factory of a repository, and the stations where one of its automations is on. A repository without a factory
 * gives no stations. `knownRepos` are the repositories of the projects.
 */
export function factoryLine(
    repo: string | undefined,
    factories: readonly Factory[],
    automations: readonly Automation[],
    knownRepos: readonly string[]
): { factory?: Factory; automated: Set<StationId> } {
    const factory = repo ? factoryOfRepo(factories, repo) : undefined;
    if (!factory) return { automated: new Set() };
    const views = factoryMap(automationsOf(factory, automations), knownRepos);
    return { factory, automated: new Set(views.filter(view => view.state === 'on').map(view => view.station.id)) };
}

/** The text of a progress for the CLI and the MCP tool: one line for each step, then one block for each pull request. */
export function progressText(progress: TaskProgress): string {
    const marks: Record<StepState, string> = { done: '[x]', working: '[~]', waiting: '[?]', blocked: '[!]', todo: '[ ]' };
    const line = (step: ProgressStep) => `${marks[step.state]} ${step.label}${step.automated ? ' (automated)' : ''}`;
    const lines = [progress.summary, ...progress.steps.map(line)];
    if (progress.lanes.length > 1) {
        for (const lane of progress.lanes) {
            lines.push('', `${lane.label}${lane.url ? `  ${lane.url}` : ''}: ${lane.summary}`, ...lane.steps.map(step => `  ${line(step)}`));
        }
    } else if (progress.lanes[0]?.url) {
        lines.push(`Pull request: ${progress.lanes[0].url}`);
    }
    return lines.join('\n');
}
