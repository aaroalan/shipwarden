import { describe, expect, it } from 'vitest';
import { automationDraftPrompt, DraftParseError, freeAutomationId, parseAutomationDraft } from './automation-draft';

describe('parseAutomationDraft', () => {
    it('reads the last JSON block, and removes "kind" and "status"', () => {
        const answer = 'First:\n```json\n{"id":"a"}\n```\nBetter:\n```json\n{"kind":"shipwarden.automation","id":"b","status":"on"}\n```';
        expect(parseAutomationDraft(answer)).toEqual({ id: 'b' });
    });

    it('reads a JSON object without a block, and skips a block that is not valid', () => {
        expect(parseAutomationDraft('The automation is {"id":"a","name":"A"}.')).toEqual({ id: 'a', name: 'A' });
        expect(parseAutomationDraft('```json\n{oops}\n```\n{"id":"c"}')).toEqual({ id: 'c' });
    });

    it('gives an error for an answer without an object', () => {
        expect(() => parseAutomationDraft('I cannot do that.')).toThrow(DraftParseError);
        expect(() => parseAutomationDraft('```json\n[1, 2]\n```')).toThrow('no JSON object');
    });
});

describe('freeAutomationId', () => {
    it('keeps a free ID, adds a number to a taken ID, and makes an ID from the name', () => {
        expect(freeAutomationId('fix-ci', 'Fix CI', [])).toBe('fix-ci');
        expect(freeAutomationId('fix-ci', 'Fix CI', ['fix-ci', 'fix-ci-2'])).toBe('fix-ci-3');
        expect(freeAutomationId('Not Valid!', 'Nightly review: main', [])).toBe('nightly-review-main');
        expect(freeAutomationId(undefined, '!!!', [])).toBe('automation');
    });
});

describe('automationDraftPrompt', () => {
    it('has the request, the reference, the repositories, the task managers, and the taken IDs', () => {
        const prompt = automationDraftPrompt({
            description: 'Each Monday, review main.',
            reference: '# Automations',
            repos: [{ name: 'app', path: '/r/app' }],
            currentRepo: '/r/app',
            connections: [{ id: 'c1', name: 'ClickUp' }],
            takenIds: ['nightly']
        });
        expect(prompt).toContain('Each Monday, review main.');
        expect(prompt).toContain('# Automations');
        expect(prompt).toContain('- app: /r/app (the current repository)');
        expect(prompt).toContain('- ClickUp: c1');
        expect(prompt).toContain('Taken IDs: nightly');
        expect(prompt).not.toContain('not a valid automation');
    });

    it('adds the answer before and its error for the second try', () => {
        const prompt = automationDraftPrompt({
            description: 'x',
            reference: 'r',
            repos: [],
            connections: [],
            takenIds: [],
            retry: { answer: '{"id":"a"}', error: 'The automation has no actions.' }
        });
        expect(prompt).toContain('- None.');
        expect(prompt).toContain('Error: The automation has no actions.');
    });
});
