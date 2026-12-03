import { describe, expect, it } from 'vitest';
import { fillPullRequestTemplate, hasTaskPlace, taskLinkText } from './pr-template';

const task = { key: 'ENG-1', title: 'Fix login', url: 'https://t/1' };
const LINK = '[ENG-1: Fix login](https://t/1)';

describe('fillPullRequestTemplate', () => {
    it('puts the task link under an "Issue" heading and the summary under "Solution"', () => {
        const text = fillPullRequestTemplate('## The Issue\n\n## The Solution\n\n## Testing Instructions\n', { summary: 'Change it.', task });
        expect(text).toBe(`## The Issue\n\nTask: ${LINK}\n\n## The Solution\n\nChange it.\n\n## Testing Instructions`);
    });

    it('puts the task link after an empty label', () => {
        const text = fillPullRequestTemplate('## Summary\n\n<!-- Say what. -->\n\n**Ticket:** \n\n## Checklist\n\n- [ ] Tests', { summary: 'Body.', task });
        expect(text).toBe(`## Summary\n\nBody.\n\n**Ticket:** ${LINK}\n\n## Checklist\n\n- [ ] Tests`);
        expect(fillPullRequestTemplate('Jira: <link>\n', { task })).toBe(`Jira: ${LINK}`);
    });

    it('removes the help comments and the empty list items, and keeps the checklists', () => {
        const template = '## Why\n\n## What changed\n\n- <!-- Summarize. -->\n\n## Verification\n\n- [ ] `npm test`\n';
        expect(fillPullRequestTemplate(template, { summary: 'Body.' })).toBe('## Why\n\n## What changed\n\nBody.\n\n## Verification\n\n- [ ] `npm test`');
    });

    it('puts the task link before the summary when the template has no place for it', () => {
        expect(fillPullRequestTemplate('## Summary\n\n## Tests', { summary: 'Body.', task })).toBe(`## Summary\n\nTask: ${LINK}\n\nBody.\n\n## Tests`);
        expect(fillPullRequestTemplate('Describe the change.', { summary: 'Body.', task, footer: 'Merge first.' })).toBe(
            `Task: ${LINK}\n\nBody.\n\nDescribe the change.\n\n---\n\nMerge first.`
        );
    });

    it('does not read a "#" line in a code block as a heading', () => {
        const template = '## Summary\n\n```sh\n# Issue\n```\n';
        expect(hasTaskPlace(template)).toBe(false);
        expect(fillPullRequestTemplate(template, { summary: 'Body.' })).toBe('## Summary\n\nBody.\n\n```sh\n# Issue\n```');
    });
});

describe('hasTaskPlace', () => {
    it('finds a task heading or a task label', () => {
        expect(hasTaskPlace('## The Issue')).toBe(true);
        expect(hasTaskPlace('- **Linear ticket:**')).toBe(true);
        expect(hasTaskPlace('## Summary\n\nCommands and results:')).toBe(false);
    });
});

describe('taskLinkText', () => {
    it('writes a Markdown link with the key', () => {
        expect(taskLinkText(task)).toBe(LINK);
        expect(taskLinkText({ title: 'No link' })).toBe('No link');
    });
});
