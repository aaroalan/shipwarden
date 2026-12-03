import { describe, expect, it } from 'vitest';
import {
    cleanDraft,
    cleanSummary,
    commitDraftPrompt,
    DEFAULT_DRAFT_SETTINGS,
    normalizeDraftSettings,
    normalizeRepoDraftSettings,
    pullRequestDraftPrompt,
    pullRequestSummaryPrompt,
    resolveDraftSettings
} from './drafts';
import { normalizeSettings } from './settings';

describe('draft settings', () => {
    it('turns Conventional Commits on by default', () => {
        expect(normalizeDraftSettings(undefined)).toEqual(DEFAULT_DRAFT_SETTINGS);
        expect(normalizeDraftSettings({ conventionalCommits: false }).conventionalCommits).toBe(false);
        expect(normalizeSettings({}).drafts.conventionalCommits).toBe(true);
    });

    it('trims the instructions and removes empty ones', () => {
        expect(normalizeDraftSettings({ commitInstructions: '  Be short. ', pullRequestInstructions: '  ' })).toEqual({
            commitInstructions: 'Be short.',
            conventionalCommits: true
        });
    });

    it('keeps only the repository values that differ from the global settings', () => {
        expect(normalizeRepoDraftSettings({})).toBeUndefined();
        expect(normalizeRepoDraftSettings({ conventionalCommits: 'yes', commitInstructions: '' })).toBeUndefined();
        expect(normalizeRepoDraftSettings({ conventionalCommits: false })).toEqual({ conventionalCommits: false });
        expect(normalizeSettings({ repos: { '/repo': { drafts: { prInstructions: 'x', pullRequestInstructions: 'Add risks.' } } } }).repos['/repo']).toEqual({
            drafts: { pullRequestInstructions: 'Add risks.' }
        });
    });

    it('adds the repository instructions after the global ones, and lets the repository change the switch', () => {
        const global = { commitInstructions: 'Global.', conventionalCommits: true };
        expect(resolveDraftSettings(global, undefined)).toEqual({ commitInstructions: ['Global.'], pullRequestInstructions: [], conventionalCommits: true });
        expect(resolveDraftSettings(global, { commitInstructions: 'Repo.', conventionalCommits: false })).toEqual({
            commitInstructions: ['Global.', 'Repo.'],
            pullRequestInstructions: [],
            conventionalCommits: false
        });
    });
});

describe('draft prompts', () => {
    const settings = resolveDraftSettings(DEFAULT_DRAFT_SETTINGS, undefined);

    it('asks for Conventional Commits only when the switch is on', () => {
        const input = { stat: ' a.txt | 1 +', diff: '+one', recentSubjects: ['feat: x'], settings };
        expect(commitDraftPrompt(input)).toContain('Conventional Commits format: "<type>');
        expect(commitDraftPrompt({ ...input, settings: { ...settings, conventionalCommits: false } })).toContain('Do not use the Conventional Commits format');
    });

    it('puts the user instructions in the commit prompt', () => {
        const prompt = commitDraftPrompt({ stat: '', diff: '+one', recentSubjects: [], settings: { ...settings, commitInstructions: ['Global.', 'Repo.'] } });
        expect(prompt).toContain('Global.\n\nRepo.');
    });

    it('tells the agent to fill in the pull request template', () => {
        const input = { branch: 'feature', base: 'origin/main', commits: ['Change a'], stat: '', diff: '+two', settings };
        expect(pullRequestDraftPrompt(input)).not.toContain('pull request template');
        const prompt = pullRequestDraftPrompt({ ...input, template: { path: '.github/pull_request_template.md', text: '## Summary' } });
        expect(prompt).toContain('pull request template (.github/pull_request_template.md)');
        expect(prompt).toContain('## Summary');
    });

    it('gives the task link and its place in the template', () => {
        const input = { branch: 'feature', base: 'origin/main', commits: [], stat: '', diff: '+two', settings };
        const task = { key: 'ENG-1', title: 'Fix login', url: 'https://t/1' };
        const withPlace = pullRequestDraftPrompt({ ...input, task, template: { path: 'pull_request_template.md', text: '## The Issue\n\n## The Solution' } });
        expect(withPlace).toContain('[ENG-1: Fix login](https://t/1)');
        expect(withPlace).toContain('The template has a place for the task');
        expect(pullRequestDraftPrompt({ ...input, task })).toContain('Put the task link in the description.');
    });
});

describe('cleanDraft', () => {
    it('removes a fence around all of the answer', () => {
        expect(cleanDraft('```\nfeat: x\n\nbody\n```')).toBe('feat: x\n\nbody');
        expect(cleanDraft('```markdown\n## Summary\n```\n')).toBe('## Summary');
    });

    it('keeps a fence inside the text', () => {
        const text = '## Summary\n\n```ts\ncode\n```';
        expect(cleanDraft(text)).toBe(text);
        const twoBlocks = '```ts\na\n```\n\nText\n\n```ts\nb\n```';
        expect(cleanDraft(twoBlocks)).toBe(twoBlocks);
    });
});

describe('pull request summary', () => {
    it('asks for one sentence with the title, the description, and the diff', () => {
        const git = { branch: 'feature', base: 'origin/main', commits: ['Change a'], stat: ' a.txt | 1 +', diff: '+two' };
        const prompt = pullRequestSummaryPrompt({ title: 'Add a sign-out button', body: 'Users can sign out.', git });
        expect(prompt).toContain('Write one sentence');
        expect(prompt).toContain('merges the branch "feature" into origin/main');
        expect(prompt).toContain('Add a sign-out button');
        expect(prompt).toContain('Users can sign out.');
        expect(prompt).toContain('+two');
    });

    it('works without the git data', () => {
        const prompt = pullRequestSummaryPrompt({ title: 'Add a sign-out button' });
        expect(prompt).not.toContain('merges the branch');
        expect(prompt).not.toContain('The diff');
    });

    it('keeps the first line of the answer, without a fence and without quotes', () => {
        expect(cleanSummary('```\n"Adds a sign-out button."\n```')).toBe('Adds a sign-out button.');
        expect(cleanSummary('\n“Adds a button.”\n\nMore text.')).toBe('Adds a button.');
        expect(cleanSummary('   ')).toBe('');
    });
});
