import { runsAgent, type TerminalSession } from './terminal';

/**
 * Returns the agent to show for a worktree: the agent that changed its state last. An agent that did not report a state
 * yet comes after the agents with a state. Returns undefined when no agent runs in the worktree.
 */
export function latestAgent(sessions: readonly TerminalSession[]): TerminalSession | undefined {
    let latest: TerminalSession | undefined;
    for (const session of sessions) {
        if (!runsAgent(session)) continue;
        if (!latest || (session.agentStateAt ?? 0) > (latest.agentStateAt ?? 0)) latest = session;
    }
    return latest;
}
