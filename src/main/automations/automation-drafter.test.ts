import { describe, expect, it } from 'vitest';
import { DraftFailedError, draftAutomation, type DraftSources } from './automation-drafter';

const definition = {
    version: 1,
    id: 'fix-ci',
    name: 'Fix failed CI',
    trigger: { type: 'ci.failed' },
    actions: [{ type: 'sendToAgent', prompt: 'Fix the checks.' }],
    limits: { approval: 'auto', maxRunsPerTarget: 3, maxRunning: 2 }
};

function sources(answers: string[]): DraftSources & { prompts: string[]; repos_: string[] } {
    const prompts: string[] = [];
    return {
        prompts,
        repos_: [],
        reference: 'REF',
        ask: async prompt => {
            prompts.push(prompt);
            return { agent: 'Codex', answer: answers.shift() ?? '' };
        },
        repos: async () => ['/r/app'],
        takenIds: async () => [],
        connections: async () => []
    };
}

const signal = new AbortController().signal;

describe('draftAutomation', () => {
    it('returns a dry-run automation that ShipWarden did not save', async () => {
        const result = await draftAutomation(sources([JSON.stringify(definition)]), { description: 'Fix CI', currentRepo: '/r/app' }, signal);
        expect(result).toMatchObject({ agent: 'Codex', problems: [], automation: { id: 'fix-ci', status: 'dry-run' } });
    });

    it('refuses an empty description without a run of the agent', async () => {
        const fake = sources([]);
        await expect(draftAutomation(fake, { description: '  ' }, signal)).rejects.toThrow(DraftFailedError);
        expect(fake.prompts).toEqual([]);
    });

    it('does not give a current repository that is not in a project', async () => {
        const fake = sources([JSON.stringify(definition)]);
        await draftAutomation(fake, { description: 'Fix CI', currentRepo: '/tmp/other' }, signal);
        expect(fake.prompts[0]).not.toContain('(the current repository)');
    });
});
