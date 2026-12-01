import { basename } from 'path';
import {
    automationDraftPrompt,
    freeAutomationId,
    parseAutomationDraft,
    type AutomationDraftResult,
    type DraftConnection,
    type DraftPromptInput
} from '@shared/automation-draft';
import { bindingProblems, normalizeAutomation, type Automation } from '@shared/automations';

/** The agent gets one more try when its first answer is not a valid automation. */
const DRAFT_TRIES = 2;

/** The parts of the app that the drafter uses. The tests give fakes. */
export interface DraftSources {
    /** The text of docs/automations.md: the format of an automation. */
    reference: string;
    /** Runs the agent of the repository (else the default agent) in print mode. It does not change files. */
    ask(prompt: string, repo: string | undefined, signal: AbortSignal): Promise<{ agent: string; answer: string }>;
    /** The repository folders of all projects. */
    repos(): Promise<string[]>;
    /** The IDs of the automations that exist. */
    takenIds(): Promise<string[]>;
    /** The enabled task manager connections. */
    connections(): Promise<DraftConnection[]>;
}

export interface DraftRequest {
    /** What the automation does, in the words of the user. */
    description: string;
    /** The repository folders of the automation. Undefined: the agent selects them from the description. */
    repos?: string[];
    /** The repository of the current worktree. The agent uses it when the description names no repository. */
    currentRepo?: string;
}

export type DraftResult = AutomationDraftResult;

/** The agent did not write a valid automation, also after the second try. */
export class DraftFailedError extends Error {}

/**
 * Writes an automation from a description in natural language. An agent in print mode writes the JSON, and the
 * automation code checks it. When the JSON is not valid, the agent gets the error and tries one more time.
 * The `shipwarden automation create` command, the MCP tool automation_create, and the Automations view use it.
 */
export async function draftAutomation(sources: DraftSources, request: DraftRequest, signal: AbortSignal): Promise<DraftResult> {
    const description = request.description.trim();
    if (!description) throw new DraftFailedError('The description is empty. Tell what the automation does.');
    const [repos, taken, connections] = await Promise.all([sources.repos(), sources.takenIds(), sources.connections()]);
    const currentRepo = request.repos?.[0] ?? (request.currentRepo && repos.includes(request.currentRepo) ? request.currentRepo : undefined);
    const input: Omit<DraftPromptInput, 'retry'> = {
        description,
        reference: sources.reference,
        repos: repos.map(path => ({ name: basename(path), path })),
        ...(currentRepo ? { currentRepo } : {}),
        connections,
        takenIds: taken
    };
    let retry: DraftPromptInput['retry'];
    for (let attempt = 1; ; attempt += 1) {
        const { agent, answer } = await sources.ask(automationDraftPrompt({ ...input, ...(retry ? { retry } : {}) }), currentRepo, signal);
        let automation: Automation;
        try {
            const raw = parseAutomationDraft(answer);
            const binding = raw.binding && typeof raw.binding === 'object' && !Array.isArray(raw.binding) ? (raw.binding as Record<string, unknown>) : {};
            automation = normalizeAutomation({
                ...raw,
                id: freeAutomationId(raw.id, typeof raw.name === 'string' ? raw.name : '', taken),
                ...(request.repos ? { binding: { ...binding, repos: request.repos } } : {})
            });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (attempt >= DRAFT_TRIES) throw new DraftFailedError(`${agent} did not write a valid automation: ${message} Give more details, and try again.`);
            retry = { answer, error: message };
            continue;
        }
        // An automation with a problem, for example a missing repository, can only be "off".
        const problems = bindingProblems(automation, repos);
        return { agent, automation: { ...automation, status: problems.length > 0 ? 'off' : 'dry-run' }, problems };
    }
}
