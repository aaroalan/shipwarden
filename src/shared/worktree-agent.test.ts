import { describe, expect, it } from 'vitest';
import type { TerminalSession } from './terminal';
import { latestAgent } from './worktree-agent';

function session(id: string, extra: Partial<TerminalSession> = {}): TerminalSession {
    return { id, title: id, cwd: '/w', worktreePath: '/w', isAgent: true, exited: false, ...extra };
}

describe('latestAgent', () => {
    it('returns undefined without an agent', () => {
        expect(latestAgent([])).toBeUndefined();
        expect(latestAgent([session('shell', { isAgent: false })])).toBeUndefined();
        expect(latestAgent([session('gone', { exited: true })])).toBeUndefined();
    });

    it('returns the agent that changed its state last', () => {
        const old = session('old', { agentState: 'done', agentStateAt: 100 });
        const recent = session('recent', { agentState: 'working', agentStateAt: 200 });
        expect(latestAgent([old, recent])?.id).toBe('recent');
        expect(latestAgent([recent, old])?.id).toBe('recent');
    });

    it('puts an agent without a state after an agent with a state', () => {
        const quiet = session('quiet');
        const known = session('known', { agentState: 'working', agentStateAt: 10 });
        expect(latestAgent([quiet, known])?.id).toBe('known');
    });

    it('counts an agent that the user started in a shell tab', () => {
        expect(latestAgent([session('shell', { isAgent: false, agentProgram: 'claude' })])?.id).toBe('shell');
    });
});
