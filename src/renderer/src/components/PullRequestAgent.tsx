import { useEffect, useState } from 'react';
import { ArrowUpRight, Bot, LoaderCircle } from 'lucide-react';
import { AGENT_STATE_LABELS, type AgentState } from '@shared/agents';
import { pluralize } from '@shared/format';
import type { RepoRef } from '@shared/github';
import type { ProjectsState } from '@shared/projects';
import type { TerminalSession } from '@shared/terminal';
import { latestAgent } from '@shared/worktree-agent';
import { useBranchWorktree, useRepoClone } from '../github/pr-worktree';
import { useAgentActivity } from '../terminal/agent-state-store';
import { useWorktreeSessions } from '../terminal/session-list-store';
import { AGENT_STATE_TONES } from './AgentDrawer';
import { Markdown } from './Markdown';
import { Age, Button, Chip } from './ui';

/** A last message with more characters or lines than this starts collapsed. */
const LONG_TEXT = 400;
const LONG_LINES = 6;
/** The number of steps that show while the agent works. "Show all" shows the others. */
const RECENT_STEPS = 4;

interface Props {
    repo: RepoRef;
    /** The head branch of the pull request. Undefined while the pull request loads. */
    branch: string | undefined;
    projects: ProjectsState | undefined;
    /** Shows the agent terminal in the drawer under the page. */
    onOpen?(session: TerminalSession): void;
    /** Gets the state of the agent at each change. Undefined when no agent runs in the worktree. */
    onState?(state: AgentState | undefined): void;
}

/**
 * The agent in the worktree of the head branch of a pull request: its state, the prompt that it works on, the steps of
 * its turn, and its last message. The user sees the work of all agents of a PR group on one page. Nothing shows when no
 * agent runs in the worktree.
 */
export function PullRequestAgent({ repo, branch, projects, onOpen, onState }: Props) {
    const clone = useRepoClone(repo, projects);
    const worktree = useBranchWorktree(clone, branch);
    const sessions = useWorktreeSessions(worktree?.path ?? '');
    const agent = worktree ? latestAgent(sessions) : undefined;
    const steps = useAgentActivity(agent?.id);
    const [expanded, setExpanded] = useState(false);
    const [allSteps, setAllSteps] = useState(false);
    const state = agent?.agentState;
    const shown = !!agent;

    useEffect(() => {
        onState?.(shown ? (state ?? 'starting') : undefined);
    }, [onState, shown, state]);
    useEffect(() => () => onState?.(undefined), [onState]);

    if (!agent) return null;

    const message = agent.agentMessage;
    const working = state === 'working';
    // A finished agent's message is its answer, in Markdown. The other messages are one line about the current state.
    const reply = state === 'done' ? message : undefined;
    const status = state === 'done' || working ? undefined : message;
    const long = !!reply && (reply.length > LONG_TEXT || reply.split('\n').length > LONG_LINES);
    // While the agent works, the last steps show. After the turn, the steps show only on request.
    const visibleSteps = allSteps ? steps : working ? steps.slice(-RECENT_STEPS) : [];
    const hiddenSteps = steps.length - visibleSteps.length;
    const prompt = (working || state === 'done' || state === 'waiting') && agent.agentPrompt;
    return (
        <div className={`pr-agent${working ? ' working' : ''}`}>
            <div className="pr-agent-head">
                <Bot size={13} strokeWidth={1.8} aria-hidden="true" />
                <span className="pr-feedback-label">Agent</span>
                {state ? (
                    <Chip tone={AGENT_STATE_TONES[state]} icon={working ? <LoaderCircle size={11} className="spin" aria-hidden="true" /> : undefined}>
                        {AGENT_STATE_LABELS[state]}
                    </Chip>
                ) : (
                    <Chip>Running</Chip>
                )}
                {status && (
                    <span className="pr-agent-status" title={status}>
                        {status}
                    </span>
                )}
                {agent.agentStateAt && <Age date={new Date(agent.agentStateAt).toISOString()} format="prose" plain />}
                {onOpen && (
                    <Button
                        size="sm"
                        variant="link"
                        className="pr-agent-open"
                        iconEnd={<ArrowUpRight size={13} />}
                        title="Show the agent terminal under this page. You can type to the agent there."
                        onClick={() => onOpen(agent)}
                    >
                        Open
                    </Button>
                )}
            </div>
            {prompt && (
                <div className="pr-agent-prompt" title={prompt}>
                    <span className="pr-agent-prompt-label">Prompt</span> {prompt}
                </div>
            )}
            {(visibleSteps.length > 0 || hiddenSteps > 0) && (
                <div className="pr-agent-steps">
                    {visibleSteps.length > 0 && (
                        <ol className="pr-agent-step-list" aria-live="polite">
                            {visibleSteps.map((step, index) => {
                                const current = working && index === visibleSteps.length - 1;
                                return (
                                    <li key={`${step.at}:${step.text}`} className={current ? 'current' : undefined} title={step.text}>
                                        {current ? <LoaderCircle size={11} className="spin" aria-hidden="true" /> : <span className="pr-agent-step-dot" />}
                                        <span className="pr-agent-step-text">{step.text}</span>
                                    </li>
                                );
                            })}
                        </ol>
                    )}
                    {(hiddenSteps > 0 || allSteps) && (
                        <Button size="sm" variant="link" onClick={() => setAllSteps(!allSteps)}>
                            {allSteps
                                ? 'Show fewer steps'
                                : visibleSteps.length > 0
                                  ? `Show ${pluralize(hiddenSteps, 'earlier step')}`
                                  : `Show ${pluralize(steps.length, 'step')}`}
                        </Button>
                    )}
                </div>
            )}
            {reply && (
                <div className="pr-agent-body">
                    <Markdown className={`pr-agent-reply${long && !expanded ? ' collapsed' : ''}`} text={reply} />
                    {long && (
                        <Button size="sm" variant="link" onClick={() => setExpanded(!expanded)}>
                            {expanded ? 'Show less' : 'Show all'}
                        </Button>
                    )}
                </div>
            )}
        </div>
    );
}
