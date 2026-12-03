import { useState } from 'react';
import { ArrowUpRight, Bot } from 'lucide-react';
import { AGENT_STATE_LABELS } from '@shared/agents';
import type { RepoRef } from '@shared/github';
import type { ProjectsState } from '@shared/projects';
import type { TerminalSession } from '@shared/terminal';
import { latestAgent } from '@shared/worktree-agent';
import { useBranchWorktree, useRepoClone } from '../github/pr-worktree';
import { useWorktreeSessions } from '../terminal/session-list-store';
import { AGENT_STATE_TONES } from './AgentDrawer';
import { Markdown } from './Markdown';
import { Age, Button, Chip } from './ui';

/** A last message with more characters or lines than this starts collapsed. */
const LONG_TEXT = 400;
const LONG_LINES = 6;

interface Props {
    repo: RepoRef;
    /** The head branch of the pull request. Undefined while the pull request loads. */
    branch: string | undefined;
    projects: ProjectsState | undefined;
    /** Shows the agent terminal in the drawer under the page. */
    onOpen?(session: TerminalSession): void;
}

/**
 * The agent in the worktree of the head branch of a pull request: its state, what it does now, and its last message.
 * The user sees the work of all agents of a PR group on one page. Nothing shows when no agent runs in the worktree.
 */
export function PullRequestAgent({ repo, branch, projects, onOpen }: Props) {
    const clone = useRepoClone(repo, projects);
    const worktree = useBranchWorktree(clone, branch);
    const sessions = useWorktreeSessions(worktree?.path ?? '');
    const agent = latestAgent(sessions);
    const [expanded, setExpanded] = useState(false);
    if (!worktree || !agent) return null;

    const state = agent.agentState;
    const message = agent.agentMessage;
    // A finished agent's message is its answer, in Markdown. The other messages are one line about the current state.
    const reply = state === 'done' ? message : undefined;
    const status = state === 'done' ? undefined : message;
    const long = !!reply && (reply.length > LONG_TEXT || reply.split('\n').length > LONG_LINES);
    return (
        <div className="pr-agent">
            <div className="pr-agent-head">
                <Bot size={13} strokeWidth={1.8} aria-hidden="true" />
                <span className="pr-feedback-label">Agent</span>
                {state ? <Chip tone={AGENT_STATE_TONES[state]}>{AGENT_STATE_LABELS[state]}</Chip> : <Chip>Running</Chip>}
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
