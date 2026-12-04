import { describe, expect, it, vi } from 'vitest';
import type { AgentUpdate } from '@shared/agents';
import { AgentStateStore, nextActivity } from './agent-state-store';

const working: AgentUpdate = { state: 'working', message: 'Edit src/a.ts', prompt: 'Fix the bug', at: 1000 };

describe('AgentStateStore', () => {
    it('notifies the listeners and gives a new snapshot when a state changes', () => {
        const store = new AgentStateStore();
        const listener = vi.fn();
        store.subscribe(listener);
        const before = store.getSnapshot();

        store.set('a', working);

        expect(listener).toHaveBeenCalledTimes(1);
        expect(store.getSnapshot()).not.toBe(before);
        expect(store.getSnapshot().get('a')).toEqual(working);
    });

    it('ignores an update that changes nothing, so the views do not render again', () => {
        const store = new AgentStateStore();
        store.set('a', working);
        const listener = vi.fn();
        store.subscribe(listener);
        const before = store.getSnapshot();

        store.set('a', { ...working });

        expect(listener).not.toHaveBeenCalled();
        expect(store.getSnapshot()).toBe(before);
    });

    it('notifies the listeners when only the message changes', () => {
        const store = new AgentStateStore();
        store.set('a', working);
        const listener = vi.fn();
        store.subscribe(listener);

        store.set('a', { ...working, message: 'Run the tests' });

        expect(listener).toHaveBeenCalledTimes(1);
        expect(store.getSnapshot().get('a')?.message).toBe('Run the tests');
    });

    it('forgets a closed session, and a delete of an unknown session changes nothing', () => {
        const store = new AgentStateStore();
        store.set('a', working);
        const listener = vi.fn();
        const unsubscribe = store.subscribe(listener);

        store.delete('unknown');
        expect(listener).not.toHaveBeenCalled();

        store.delete('a');
        expect(listener).toHaveBeenCalledTimes(1);
        expect(store.getSnapshot().has('a')).toBe(false);

        unsubscribe();
        store.set('b', working);
        expect(listener).toHaveBeenCalledTimes(1);
    });
});

describe('agent activity', () => {
    it('adds a step for each new working message, and starts a new list at a new turn', () => {
        const store = new AgentStateStore();
        store.set('a', { state: 'working', message: 'Reading your prompt', newTurn: true, at: 1 });
        store.set('a', { state: 'working', message: 'Editing a.ts', at: 2 });
        store.set('a', { state: 'working', message: 'Editing a.ts', at: 3 });
        store.set('a', { state: 'done', message: 'Fixed it.', at: 4 });
        expect(
            store
                .getActivity()
                .get('a')
                ?.map(step => step.text)
        ).toEqual(['Reading your prompt', 'Editing a.ts']);

        store.set('a', { state: 'working', message: 'Reading your prompt', newTurn: true, at: 5 });
        expect(
            store
                .getActivity()
                .get('a')
                ?.map(step => step.text)
        ).toEqual(['Reading your prompt']);

        store.delete('a');
        expect(store.getActivity().has('a')).toBe(false);
    });

    it('keeps only the last steps', () => {
        let steps = nextActivity(undefined, { state: 'working', message: 'step 0', newTurn: true, at: 0 });
        for (let index = 1; index < 50; index++) steps = nextActivity(steps, { state: 'working', message: `step ${index}`, at: index });
        expect(steps).toHaveLength(30);
        expect(steps[steps.length - 1].text).toBe('step 49');
    });
});
