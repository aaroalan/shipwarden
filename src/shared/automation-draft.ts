import { fence } from './ask-agent';
import { isAutomationId, type Automation } from './automations';

/**
 * An automation from a description in natural language. An agent in print mode reads the description and the
 * automation docs, and answers with the JSON of one automation. ShipWarden checks the JSON with `normalizeAutomation`.
 * When the JSON is not valid, the agent gets the error and tries one more time.
 *
 * The functions of this module use no Electron API and no browser API.
 */

/** An automation that an agent wrote. ShipWarden did not save it. */
export interface AutomationDraftResult {
    /** The name of the agent that wrote the automation. */
    agent: string;
    /** The automation. It is "dry-run", or "off" when it has problems. */
    automation: Automation;
    /** The problems that stop the automation from running on this Mac, for example a missing collection. */
    problems: string[];
}

/** A repository that the automation can use. */
export interface DraftRepo {
    name: string;
    path: string;
}

/** A task manager connection that a "task.new" automation can use. */
export interface DraftConnection {
    id: string;
    name: string;
}

export interface DraftPromptInput {
    /** The request of the user, for example "When CI fails on an eng-* branch, send the failed checks to the agent". */
    description: string;
    /** The text of docs/automations.md. */
    reference: string;
    repos: readonly DraftRepo[];
    /** The repository of the current worktree, when the request comes from one. */
    currentRepo?: string;
    connections: readonly DraftConnection[];
    /** The IDs of the automations that exist. The new ID must be different. */
    takenIds: readonly string[];
    /** The answer before and its error, for the second try. */
    retry?: { answer: string; error: string };
}

/** Returns the text in a code fence that the text cannot close. */
function fenced(text: string): string {
    const marks = fence(text);
    return `${marks}\n${text}\n${marks}`;
}

/** Returns the prompt that asks the agent for the JSON of one automation. */
export function automationDraftPrompt(input: DraftPromptInput): string {
    const repos = input.repos.length
        ? input.repos.map(repo => `- ${repo.name}: ${repo.path}${repo.path === input.currentRepo ? ' (the current repository)' : ''}`).join('\n')
        : '- None.';
    const connections = input.connections.length ? input.connections.map(item => `- ${item.name}: ${item.id}`).join('\n') : '- None.';
    const parts = [
        'Write one ShipWarden automation for the request of the user. The reference below tells the JSON format, the triggers, the conditions, the variables, and the actions.',
        '',
        'Rules:',
        '- Answer with one JSON object in a ```json block. Write nothing after the block.',
        '- Give "version": 1, "id", "name", "description", "trigger", "actions", and "limits". Add "conditions" only when the request needs them.',
        '- The "id" has only lowercase letters, digits, and hyphens. It must not be one of the taken IDs.',
        '- "description" tells in one or two sentences what the automation does.',
        '- Add "binding" with "repos" when the automation is for some repositories only. Use only the folders of the list below. A schedule and a task automation need one repository: use the current repository when the request does not name one.',
        '- A "task.new" automation needs "binding.connectionId" from the list of task managers. Leave out "collections". The user selects them in ShipWarden.',
        '- Do not write a secret value. An HTTP request uses "{{secret.NAME}}", and the description tells the user to set the secret.',
        '- Do not add "status". ShipWarden sets it.',
        '- Use only the triggers, the actions, and the variables of the reference.',
        '',
        `Repositories:\n${repos}`,
        '',
        `Task managers:\n${connections}`,
        '',
        `Taken IDs: ${input.takenIds.length ? input.takenIds.join(', ') : 'none'}`,
        '',
        'Reference:',
        fenced(input.reference),
        '',
        'Request of the user:',
        fenced(input.description)
    ];
    if (input.retry) {
        parts.push(
            '',
            'Your answer before was not a valid automation.',
            'Answer before:',
            fenced(input.retry.answer),
            `Error: ${input.retry.error}`,
            'Fix the error, and answer again with the full JSON.'
        );
    }
    return parts.join('\n');
}

/** The most "{" positions that the parse tries in an answer without a valid JSON block. */
const MAX_STARTS = 50;

/** An answer of the agent that has no JSON object. */
export class DraftParseError extends Error {}

/**
 * Returns the JSON object of the answer: the last ```json block, else the text from the first "{" to the last "}".
 * The "kind" of an export goes away. Throws a DraftParseError when the answer has no JSON object.
 */
export function parseAutomationDraft(answer: string): Record<string, unknown> {
    const blocks = [...answer.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map(match => match[1]);
    // Without a valid block, the object can start at any "{" and ends at the last "}".
    const end = answer.lastIndexOf('}');
    const starts = [...answer.matchAll(/\{/g)]
        .map(match => match.index ?? 0)
        .filter(start => start < end)
        .slice(0, MAX_STARTS);
    const candidates = [...blocks.reverse(), ...starts.map(start => answer.slice(start, end + 1))];
    for (const text of candidates) {
        try {
            const value = JSON.parse(text) as unknown;
            if (value && typeof value === 'object' && !Array.isArray(value)) {
                const { kind: _kind, status: _status, ...rest } = value as Record<string, unknown>;
                return rest;
            }
        } catch {
            // The next candidate can be valid.
        }
    }
    throw new DraftParseError('The answer has no JSON object.');
}

/** Returns the ID, or the ID with "-2", "-3", and so on when the ID is taken. A wrong ID comes from the name. */
export function freeAutomationId(id: unknown, name: string, taken: readonly string[]): string {
    const fromName = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
    const base = typeof id === 'string' && isAutomationId(id) ? id : fromName || 'automation';
    if (!taken.includes(base)) return base;
    let index = 2;
    while (taken.includes(`${base}-${index}`)) index += 1;
    return `${base}-${index}`;
}
