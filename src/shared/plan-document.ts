import { PLAN_STATUS_LABELS, STEP_STATUS_LABELS, type Plan, type PlanStep } from './plans';

/**
 * A plan as one HTML page to read or print, for example as a PDF for a team member. The page has no script. The main
 * process prints it to a PDF in a hidden window.
 *
 * The functions of this module use no Electron API and no browser API. The page supplies the Markdown converter.
 */

export interface PlanDocumentOptions {
    /** The name of the project of the plan. */
    projectName: string;
    /** The short name of a repository, for example "web" for "/Users/me/code/web". */
    repoLabel(repo: string): string;
    /** Converts Markdown to safe HTML. The caller must remove scripts and other active content. */
    markdown(text: string): string;
    /** The time of the export, in milliseconds. */
    now: number;
}

/** The most characters of the file name, before ".pdf". */
const MAX_FILE_NAME = 80;

/** Returns the file name of the PDF of a plan, for example "Demo organizations.pdf". */
export function planPdfFileName(title: string): string {
    const name = title
        .replace(/[/\\:*?"<>|\u0000-\u001f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_FILE_NAME)
        .trim();
    return `${name || 'Plan'}.pdf`;
}

/** Returns the full HTML page of a plan. */
export function planDocumentHtml(plan: Plan, options: PlanDocumentOptions): string {
    const { markdown } = options;
    const date = new Date(options.now).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    const meta = [options.projectName, PLAN_STATUS_LABELS[plan.status], `Exported ${date}`].filter(Boolean).map(escapeHtml).join(' · ');
    const steps = plan.steps.filter(step => !step.depth);
    const sections: string[] = [];

    if (plan.idea.trim()) sections.push(section('Idea', `<div class="md">${markdown(plan.idea)}</div>`));
    if (plan.approach?.trim()) sections.push(section('Approach', `<div class="md">${markdown(plan.approach)}</div>`));
    if (plan.highlights?.length) {
        const rows = plan.highlights.map(item => `<dt>${escapeHtml(item.label)}</dt><dd>${escapeHtml(item.text)}</dd>`).join('');
        sections.push(section('Key facts', `<dl class="facts">${rows}</dl>`));
    }
    if (plan.decisions?.length) {
        const items = plan.decisions
            .map(decision => {
                const mark = decision.confirmed ? '<span class="tag ok">Confirmed</span>' : '<span class="tag">Not confirmed</span>';
                const detail = decision.detail?.trim() ? `<p class="detail">${escapeHtml(decision.detail)}</p>` : '';
                return `<li><p>${escapeHtml(decision.text)} ${mark}</p>${detail}</li>`;
            })
            .join('');
        sections.push(section('Decisions', `<ul class="decisions">${items}</ul>`));
    }
    if (steps.length > 0) {
        const items = steps.map((step, index) => stepHtml(step, index, options)).join('');
        sections.push(section(`Steps (${steps.length})`, `<ol class="steps">${items}</ol>`));
    }
    if (plan.summary?.trim()) sections.push(section('Full write-up', `<div class="md">${markdown(plan.summary)}</div>`));

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data:; style-src 'unsafe-inline'">
<title>${escapeHtml(plan.title)}</title>
<style>${STYLES}</style>
</head>
<body>
<header>
<h1>${escapeHtml(plan.title)}</h1>
<p class="meta">${meta}</p>
</header>
${sections.join('\n')}
</body>
</html>`;
}

function stepHtml(step: PlanStep, index: number, options: PlanDocumentOptions): string {
    const facts: string[] = [];
    if (step.repo) facts.push(`Repository: ${escapeHtml(options.repoLabel(step.repo))}`);
    if (step.branch) facts.push(`Branch: <code>${escapeHtml(step.branch)}</code>`);
    if (step.pr) facts.push(`Pull request: <a href="${escapeHtml(safeUrl(step.pr.url))}">#${step.pr.number}</a>`);
    if (step.task.kind === 'existing') {
        const label = escapeHtml(step.task.link.key || step.task.link.title || 'Task');
        facts.push(step.task.link.url ? `Task: <a href="${escapeHtml(safeUrl(step.task.link.url))}">${label}</a>` : `Task: ${label}`);
    }
    const status = step.skip ? 'Skipped' : STEP_STATUS_LABELS[step.status];
    const summary = step.summary?.trim() ? `<p class="summary">${escapeHtml(step.summary)}</p>` : '';
    const touches = step.touches?.length ? `<p class="touches">Changes: ${step.touches.map(item => `<code>${escapeHtml(item)}</code>`).join(', ')}</p>` : '';
    const description = step.description.trim() ? `<div class="md">${options.markdown(step.description)}</div>` : '';
    return `<li class="step">
<h3><span class="number">${index + 1}.</span> ${escapeHtml(step.title)} <span class="tag">${escapeHtml(status)}</span></h3>
${facts.length > 0 ? `<p class="facts-line">${facts.join(' · ')}</p>` : ''}
${summary}${touches}${description}
</li>`;
}

function section(title: string, body: string): string {
    return `<section><h2>${escapeHtml(title)}</h2>${body}</section>`;
}

/** Returns the URL when it is a web link. Other links (for example "javascript:") become "#". */
function safeUrl(url: string): string {
    return /^https?:\/\//i.test(url) ? url : '#';
}

export function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** A light page for print. The PDF looks the same in every app theme. */
const STYLES = `
@page { size: A4; margin: 18mm 16mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; color: #1f2328; background: #fff; font: 10.5pt/1.5 -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif; }
header { border-bottom: 1px solid #d0d7de; padding-bottom: 10px; margin-bottom: 18px; }
h1 { font-size: 20pt; line-height: 1.25; margin: 0 0 4px; }
.meta { color: #59636e; margin: 0; }
section { margin-bottom: 20px; }
h2 { font-size: 13pt; margin: 0 0 8px; padding-bottom: 4px; border-bottom: 1px solid #eaeef2; break-after: avoid; }
h3 { font-size: 11pt; margin: 0 0 4px; break-after: avoid; }
a { color: #0969da; text-decoration: none; }
code { font: 9pt/1.4 ui-monospace, "SF Mono", Menlo, monospace; background: #f3f4f6; border-radius: 4px; padding: 1px 4px; }
pre { background: #f6f8fa; border-radius: 6px; padding: 8px 10px; white-space: pre-wrap; word-break: break-word; break-inside: avoid; }
pre code { background: none; padding: 0; }
img { max-width: 100%; }
table { border-collapse: collapse; margin: 8px 0; }
th, td { border: 1px solid #d0d7de; padding: 4px 8px; text-align: left; vertical-align: top; }
blockquote { margin: 8px 0; padding-left: 10px; border-left: 3px solid #d0d7de; color: #59636e; }
.md > :first-child { margin-top: 0; }
.md > :last-child { margin-bottom: 0; }
.md h1, .md h2, .md h3, .md h4 { font-size: 11pt; border: 0; margin: 12px 0 4px; padding: 0; }
.facts { display: grid; grid-template-columns: max-content 1fr; gap: 4px 14px; margin: 0; }
.facts dt { font-weight: 600; }
.facts dd { margin: 0; }
.decisions, .steps { margin: 0; padding: 0; list-style: none; }
.decisions li { margin-bottom: 8px; break-inside: avoid; }
.decisions p { margin: 0; }
.detail, .facts-line, .touches { color: #59636e; margin: 2px 0 0; }
.step { border: 1px solid #d0d7de; border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; }
.step .number { color: #59636e; }
.summary { margin: 6px 0; }
.step .md { margin-top: 8px; padding-top: 8px; border-top: 1px solid #eaeef2; }
.tag { display: inline-block; font-size: 8pt; font-weight: 600; color: #59636e; background: #eaeef2; border-radius: 10px; padding: 1px 7px; vertical-align: 1px; }
.tag.ok { color: #1a7f37; background: #dafbe1; }
.md-check { display: inline-block; width: 10px; height: 10px; border: 1px solid #8c959f; border-radius: 2px; margin-right: 6px; vertical-align: -1px; }
.md-check.on { background: #1a7f37; border-color: #1a7f37; }
li:has(> .md-check) { list-style: none; }
`;
