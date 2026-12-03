import type { TaskLink } from './tasks';

/**
 * Fills a pull request template with the text of a change, so that the pull request keeps the structure of the
 * repository. The functions are pure, so the main process (the MCP tools) and the page (the plan runner and the
 * Create pull request form) use the same code.
 */

/** The task of a pull request. */
export type PullRequestTask = Pick<TaskLink, 'title' | 'key' | 'url'>;

/** The text that goes into a template. */
export interface PullRequestContent {
    /** The description of the change. It goes into the section for the summary. */
    summary?: string;
    /** The task of the change. Its link goes into the place for the task. */
    task?: PullRequestTask;
    /** Text for the end of the description, for example the merge order of a plan. */
    footer?: string;
}

/** The words that show a place for the task link, in a heading or in a label such as "Ticket:". */
const TASK_WORDS = /\b(tasks?|tickets?|issues?|stor(?:y|ies)|jira|clickup|linear|asana|shortcut|trello|work items?)\b/i;

/** The words that show the section for the summary of the change. */
const SUMMARY_WORDS = /\b(summary|description|describe|overview|what|changes?|changed|solution|context|details|about)\b/i;

const HEADING = /^#{1,6}\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*(`{3,}|~{3,})/;

/**
 * A label line with an empty value, for example "Ticket:", "- **Jira:**", or "Task: <link>".
 * Group 1 is the start of the line up to the colon and the bold marks after it. Group 2 is the label.
 */
const LABEL_LINE = /^(\s*(?:[-*]\s+)?(?:\*\*|__)?([A-Za-z][A-Za-z ]{0,30}?)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?)\s*(?:#|<[^>]*>|\[[^\]]*\]\(\s*\)|n\/?a|tbd)?\s*$/i;

/** Returns the Markdown link of a task, for example "[ENG-1234: Fix the login](https://…)". */
export function taskLinkText(task: PullRequestTask): string {
    const label = task.key ? `${task.key}: ${task.title}` : task.title;
    return task.url ? `[${label}](${task.url})` : label;
}

/** Removes the HTML comments, which only help the author, and the list items that become empty. */
function withoutHelpComments(template: string): string {
    return template
        .replace(/<!--[\s\S]*?-->/g, '')
        .split('\n')
        .filter(line => !/^\s*[-*]\s*$/.test(line))
        .map(line => line.replace(/\s+$/, ''))
        .join('\n');
}

interface Section {
    /** The heading text. Undefined for the lines before the first heading. */
    heading?: string;
    /** The heading line. */
    line?: string;
    body: string[];
}

/** Splits a template at its headings. A "#" line in a code block is not a heading. */
function sectionsOf(template: string): Section[] {
    const sections: Section[] = [{ body: [] }];
    let fence: string | undefined;
    for (const line of template.split('\n')) {
        const marker = FENCE.exec(line)?.[1];
        if (marker && (!fence || marker.startsWith(fence))) fence = fence ? undefined : marker;
        const heading = fence || marker ? undefined : HEADING.exec(line);
        if (heading) sections.push({ heading: heading[1], line, body: [] });
        else sections[sections.length - 1].body.push(line);
    }
    return sections;
}

/** Returns the index of the first line of a section body that is a label for the task, or -1. */
function taskLabelLine(body: string[]): number {
    return body.findIndex(line => {
        const match = LABEL_LINE.exec(line);
        return !!match && TASK_WORDS.test(match[2]);
    });
}

/** Puts lines at the start of a section body, with one empty line before and after them. */
function prepend(section: Section, lines: string[]): void {
    const rest = section.body.join('\n').trim();
    section.body = ['', ...lines, ...(rest ? ['', rest] : []), ''];
}

/** Returns true when the template has a place for the task link: a label such as "Ticket:", or a heading such as "Issue". */
export function hasTaskPlace(template: string): boolean {
    return sectionsOf(withoutHelpComments(template)).some(
        section => taskLabelLine(section.body) >= 0 || (!!section.heading && TASK_WORDS.test(section.heading))
    );
}

/**
 * Fills a pull request template:
 * 1. The task link goes into the place for the task: first a label with an empty value (for example "Ticket:"), then a
 *    heading such as "Issue" or "Task". Without such a place, the link goes before the summary.
 * 2. The summary goes into the first section with a heading such as "Summary", "What changed", or "Solution". Without
 *    such a heading, it goes into the first section.
 * 3. The footer goes at the end, after a line.
 * The headings, the checklists, and the other text of the template stay. The HTML comments are removed.
 */
export function fillPullRequestTemplate(template: string, content: PullRequestContent): string {
    const sections = sectionsOf(withoutHelpComments(template));
    const headed = sections.filter(section => section.heading !== undefined);
    const summary = content.summary?.trim();
    const link = content.task ? taskLinkText(content.task) : undefined;

    let linkPlaced = !link;
    if (link) {
        for (const section of sections) {
            const at = taskLabelLine(section.body);
            if (at < 0) continue;
            const start = LABEL_LINE.exec(section.body[at])?.[1] ?? '';
            section.body[at] = `${start.replace(/\s+$/, '')} ${link}`;
            linkPlaced = true;
            break;
        }
    }
    const taskSection = linkPlaced ? undefined : headed.find(section => TASK_WORDS.test(section.heading ?? ''));
    const summarySection =
        headed.find(section => section !== taskSection && SUMMARY_WORDS.test(section.heading ?? '')) ??
        headed.find(section => section !== taskSection) ??
        sections[0];

    if (taskSection && link) prepend(taskSection, [`Task: ${link}`]);
    const summaryLines = [...(!linkPlaced && !taskSection && link ? [`Task: ${link}`] : []), ...(summary ? [summary] : [])];
    if (summaryLines.length) prepend(summarySection, summaryLines.length === 2 ? [summaryLines[0], '', summaryLines[1]] : summaryLines);

    const text = sections
        .flatMap(section => (section.line === undefined ? section.body : [section.line, ...section.body]))
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    const footer = content.footer?.trim();
    return footer ? `${text}\n\n---\n\n${footer}` : text;
}
