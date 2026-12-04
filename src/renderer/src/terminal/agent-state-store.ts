import { useMemo, useSyncExternalStore } from 'react';
import type { AgentProgram } from '@shared/agent-programs';
import type { AgentUpdate } from '@shared/agents';
import type { TerminalSession } from '@shared/terminal';

/** The most steps that the store keeps for each session. */
const MAX_ACTIVITY = 30;

/** One step of the work of an agent in its current turn, for example "Editing App.tsx". */
export interface AgentStep {
    at: number;
    text: string;
}

/**
 * Returns the steps of the current turn after an update. A new turn starts an empty list. A "working" update with a
 * new message adds a step. The list keeps only the last `MAX_ACTIVITY` steps.
 */
export function nextActivity(steps: readonly AgentStep[] | undefined, update: AgentUpdate): readonly AgentStep[] {
    const current = update.newTurn ? [] : (steps ?? []);
    const text = update.state === 'working' ? update.message : undefined;
    if (!text || current[current.length - 1]?.text === text) return current;
    return [...current, { at: update.at, text }].slice(-MAX_ACTIVITY);
}

/**
 * The newest agent state of each terminal session, from the agent hooks.
 * An agent reports its state at each tool call. The state is kept here and not in the state of `App`, so that only
 * the views that show it render again, and not the full app with the terminal that the user types in.
 */
export class AgentStateStore {
    private updates: ReadonlyMap<string, AgentUpdate> = new Map();
    private programs: ReadonlyMap<string, AgentProgram | null> = new Map();
    private activity: ReadonlyMap<string, readonly AgentStep[]> = new Map();
    private readonly listeners = new Set<() => void>();

    /** Records the state of a session. An update that changes nothing does not render the views again. */
    set(id: string, update: AgentUpdate): void {
        const current = this.updates.get(id);
        if (
            current &&
            current.state === update.state &&
            current.message === update.message &&
            current.prompt === update.prompt &&
            current.at === update.at &&
            current.waitFor === update.waitFor &&
            current.model === update.model &&
            current.transcript === update.transcript
        ) {
            return;
        }
        const steps = this.activity.get(id);
        const nextSteps = nextActivity(steps, update);
        if (nextSteps !== steps) {
            const activity = new Map(this.activity);
            activity.set(id, nextSteps);
            this.activity = activity;
        }
        const next = new Map(this.updates);
        next.set(id, update);
        this.update(next);
    }

    /** Records the agent program that runs in a shell tab. Null means that the agent stopped. */
    setProgram(id: string, program: AgentProgram | null): void {
        if (this.programs.get(id) === program) {
            return;
        }
        const next = new Map(this.programs);
        next.set(id, program);
        this.programs = next;
        this.listeners.forEach(listener => listener());
    }

    /** Forgets the state of a session that closed. */
    delete(id: string): void {
        if (this.activity.has(id)) {
            const next = new Map(this.activity);
            next.delete(id);
            this.activity = next;
        }
        if (this.programs.has(id)) {
            const next = new Map(this.programs);
            next.delete(id);
            this.programs = next;
        }
        if (this.updates.has(id)) {
            const next = new Map(this.updates);
            next.delete(id);
            this.update(next);
        }
    }

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    /** The states by session ID. The map is new after each change, so React can compare it. */
    getSnapshot = (): ReadonlyMap<string, AgentUpdate> => this.updates;

    /** The agent programs of the shell tabs by session ID (null: the agent stopped). The map is new after each change. */
    getPrograms = (): ReadonlyMap<string, AgentProgram | null> => this.programs;

    /** The steps of the current turn of each session, oldest first. The map is new after each change. */
    getActivity = (): ReadonlyMap<string, readonly AgentStep[]> => this.activity;

    private update(next: ReadonlyMap<string, AgentUpdate>): void {
        this.updates = next;
        this.listeners.forEach(listener => listener());
    }
}

export const agentStateStore = new AgentStateStore();

/** Applies agent states and programs from the store to the sessions. */
export function withAgentStore(
    sessions: TerminalSession[],
    updates: ReadonlyMap<string, AgentUpdate> = agentStateStore.getSnapshot(),
    programs: ReadonlyMap<string, AgentProgram | null> = agentStateStore.getPrograms()
): TerminalSession[] {
    if (updates.size === 0 && programs.size === 0) return sessions;
    return sessions.map(session => {
        const update = updates.get(session.id);
        const withState = update
            ? {
                  ...session,
                  agentState: update.state,
                  agentMessage: update.message,
                  agentPrompt: update.prompt,
                  agentStateAt: update.at,
                  agentWaitFor: update.waitFor,
                  ...(update.model ? { agentModel: update.model } : {}),
                  ...(update.transcript ? { agentTranscript: update.transcript } : {})
              }
            : session;
        // The program from the event is newer than the program in the session list.
        return programs.has(session.id) ? { ...withState, agentProgram: programs.get(session.id) ?? undefined } : withState;
    });
}

/** Applies the newest agent states and programs to the sessions. Renders again when one of them changes. */
export function useAgentSessions(sessions: TerminalSession[]): TerminalSession[] {
    const updates = useSyncExternalStore(agentStateStore.subscribe, agentStateStore.getSnapshot);
    const programs = useSyncExternalStore(agentStateStore.subscribe, agentStateStore.getPrograms);
    return useMemo(() => withAgentStore(sessions, updates, programs), [sessions, updates, programs]);
}

/** The steps of the current turn of an agent session, oldest first. Renders again when a step comes. */
export function useAgentActivity(sessionId: string | undefined): readonly AgentStep[] {
    const activity = useSyncExternalStore(agentStateStore.subscribe, agentStateStore.getActivity);
    return (sessionId ? activity.get(sessionId) : undefined) ?? NO_STEPS;
}

const NO_STEPS: readonly AgentStep[] = [];
