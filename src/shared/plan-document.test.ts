import { describe, expect, it } from 'vitest';
import { escapeHtml, planDocumentHtml, planPdfFileName } from './plan-document';
import { newPlan, newStep, type Plan } from './plans';

const options = {
    projectName: 'Acme',
    repoLabel: (repo: string) => repo.split('/').pop() ?? repo,
    markdown: (text: string) => `<p>${escapeHtml(text)}</p>`,
    now: Date.UTC(2026, 11, 1, 12)
};

function plan(change: Partial<Plan> = {}): Plan {
    return { ...newPlan('project-1', 0), title: 'Demo organizations', idea: 'Add demo orgs', ...change };
}

describe('planPdfFileName', () => {
    it('uses the title of the plan', () => {
        expect(planPdfFileName('Demo organizations')).toBe('Demo organizations.pdf');
    });

    it('removes the characters that a file name cannot have', () => {
        expect(planPdfFileName('Fix a/b: "c"?')).toBe('Fix a b c.pdf');
    });

    it('uses "Plan" for an empty title', () => {
        expect(planPdfFileName('  /  ')).toBe('Plan.pdf');
    });
});

describe('planDocumentHtml', () => {
    it('shows the title, the project, the status, and the date', () => {
        const html = planDocumentHtml(plan(), options);
        expect(html).toContain('<h1>Demo organizations</h1>');
        expect(html).toContain('Acme · Draft · Exported December 1, 2026');
    });

    it('escapes the text of the plan', () => {
        const html = planDocumentHtml(plan({ title: '<script>alert(1)</script>' }), options);
        expect(html).not.toContain('<script>');
        expect(html).toContain('&lt;script&gt;');
    });

    it('shows the decisions, the key facts, and the steps', () => {
        const step = { ...newStep(), title: 'Add the table', repo: '/code/api', summary: 'A new table', description: 'Write SQL' };
        const html = planDocumentHtml(
            plan({
                highlights: [{ label: 'Data model', text: 'is_demo flag' }],
                decisions: [{ id: 'd1', text: 'One demo org per director', confirmed: true }],
                steps: [step]
            }),
            options
        );
        expect(html).toContain('<dt>Data model</dt><dd>is_demo flag</dd>');
        expect(html).toContain('One demo org per director <span class="tag ok">Confirmed</span>');
        expect(html).toContain('Steps (1)');
        expect(html).toContain('Add the table');
        expect(html).toContain('Repository: api');
        expect(html).toContain('<p>Write SQL</p>');
    });

    it('does not link to a URL that is not a web link', () => {
        const step = { ...newStep(), title: 'Step', pr: { number: 4, url: 'javascript:alert(1)', base: 'main' } };
        const html = planDocumentHtml(plan({ steps: [step] }), options);
        expect(html).toContain('<a href="#">#4</a>');
    });
});
