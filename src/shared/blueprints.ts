import {
    AUTOMATION_FORMAT_VERSION,
    AUTOMATION_TEMPLATES,
    AutomationError,
    actsOnTasks,
    actsOnWorktrees,
    bindingProblems,
    flattenActions,
    isAutomationId,
    needsRepo,
    normalizeDefinition,
    portableDefinition,
    slugId,
    uniqueId,
    type Automation,
    type AutomationDefinition,
    type AutomationStatus,
    type StationChoice,
    type StationId
} from './automations';
import { checkFactories, newFactoryId, normalizeFactory, requireRepos, withFactory, type Factory } from './factories';

/**
 * Blueprints and the factory map.
 *
 * A blueprint is a named set of automations that work together, for example "Ticket to pull request". The user applies
 * a blueprint in one step. A blueprint file contains only the portable part of each automation, so a user can export
 * a blueprint and give it to a different user.
 *
 * The factory map puts each automation on a station of the line: intake, build, pull request, CI, review, merge, and
 * cleanup. A station without an automation is a gap.
 *
 * The functions of this module use no Electron API and no browser API. The main process and the page both use them.
 */

/** The version of the blueprint file format. A file with a larger version is from a newer ShipWarden. */
export const BLUEPRINT_FORMAT_VERSION = 1;

/** The value of the "kind" field. It marks a JSON text as a ShipWarden blueprint. */
export const BLUEPRINT_KIND = 'shipwarden.blueprint';

/** The most automations in one blueprint. */
export const MAX_BLUEPRINT_AUTOMATIONS = 30;

const MAX_NAME_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 1000;

export interface Blueprint {
    version: number;
    id: string;
    name: string;
    description?: string;
    /** The portable part of each automation. A blueprint has no binding and no status. */
    automations: AutomationDefinition[];
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Stations of the factory map                                                                                        */
/* ------------------------------------------------------------------------------------------------------------------ */

export type { StationId } from './automations';

export interface Station {
    id: StationId;
    label: string;
    /** What occurs at the station when an automation is on it. */
    description: string;
    /** The ID of the automation template that fills the station. */
    suggestion: string;
}

/** The stations of the line, in order. */
export const STATIONS: readonly Station[] = [
    { id: 'intake', label: 'Intake', description: 'New tasks start agents.', suggestion: 'start-tasks' },
    { id: 'build', label: 'Build', description: 'ShipWarden helps the agents while they work.', suggestion: 'warn-overlap' },
    { id: 'pullRequest', label: 'Pull request', description: 'A finished agent opens a pull request.', suggestion: 'open-pull-request' },
    { id: 'ci', label: 'CI', description: 'Agents fix the failed checks.', suggestion: 'fix-ci' },
    { id: 'review', label: 'Review', description: 'Agents answer the review comments.', suggestion: 'address-comments' },
    { id: 'merge', label: 'Merge', description: 'Agents resolve the merge conflicts.', suggestion: 'resolve-conflicts' },
    { id: 'cleanup', label: 'Cleanup', description: 'After the merge, the task closes and the worktree goes away.', suggestion: 'clean-up-merged' }
];

/**
 * Returns the station of an automation, or undefined for an automation that is not on the line. The "station" field of
 * the automation wins. Without it, the trigger selects the station (see `stationByTrigger`).
 */
export function stationOf(automation: Pick<AutomationDefinition, 'trigger' | 'actions' | 'station'>): StationId | undefined {
    if (automation.station === 'none') return undefined;
    return automation.station ?? stationByTrigger(automation);
}

/**
 * Puts an automation on a station of the map. "auto" lets the trigger select the station. A choice that is the same as
 * the station of the trigger also removes the field. Returns undefined when the station does not change.
 */
export function withStation(automation: Automation, choice: StationChoice | 'auto'): Automation | undefined {
    const { station: _old, ...rest } = automation;
    const byTrigger = stationByTrigger(automation);
    const keep = choice === 'auto' || choice === byTrigger || (choice === 'none' && byTrigger === undefined) ? undefined : choice;
    if (keep === automation.station) return undefined;
    return keep === undefined ? rest : { ...rest, station: keep };
}

/**
 * Returns the station that the trigger selects, or undefined, for example for a daily summary or a manual button that
 * only sends a notification.
 */
export function stationByTrigger(automation: Pick<AutomationDefinition, 'trigger' | 'actions'>): StationId | undefined {
    const trigger = automation.trigger;
    const starts = flattenActions(automation.actions).some(action => action.type === 'startAgent' || action.type === 'queueTask');
    switch (trigger.type) {
        case 'task.new':
            return 'intake';
        case 'schedule':
            return starts ? 'intake' : undefined;
        case 'manual':
            return actsOnTasks(trigger) && starts ? 'intake' : undefined;
        case 'agent.needsInput':
        case 'worktree.overlap':
        case 'usage.threshold':
            return 'build';
        case 'agent.done':
            return 'pullRequest';
        case 'ci.failed':
            return 'ci';
        case 'pr.comment':
            return 'review';
        case 'pr.conflict':
            return 'merge';
        case 'pr.merged':
            return 'cleanup';
    }
}

/**
 * The state of a station:
 * - on: an automation of the station is on.
 * - dry-run: no automation is on, and one is a dry run.
 * - setup: no automation can run. One needs a value, for example a repository.
 * - off: all automations of the station are off.
 * - missing: the station has no automation.
 */
export type StationState = 'on' | 'dry-run' | 'setup' | 'off' | 'missing';

export interface StationView {
    station: Station;
    state: StationState;
    automations: Automation[];
}

/** Returns the stations with their automations and their states. `knownRepos` are the repositories of the projects. */
export function factoryMap(automations: readonly Automation[], knownRepos: readonly string[]): StationView[] {
    return STATIONS.map(station => {
        const items = automations.filter(automation => stationOf(automation) === station.id);
        const ready = items.filter(automation => bindingProblems(automation, knownRepos).length === 0);
        const state: StationState = ready.some(item => item.status === 'on')
            ? 'on'
            : ready.some(item => item.status === 'dry-run')
              ? 'dry-run'
              : items.length > ready.length
                ? 'setup'
                : items.length > 0
                  ? 'off'
                  : 'missing';
        return { station, state, automations: items };
    });
}

/** The automations that are not on a station of the line. */
export function offTheLine(automations: readonly Automation[]): Automation[] {
    return automations.filter(automation => stationOf(automation) === undefined);
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Built-in blueprints                                                                                                */
/* ------------------------------------------------------------------------------------------------------------------ */

/** Returns the definitions of the automation templates with these IDs, in this order. */
function fromTemplates(ids: readonly string[]): AutomationDefinition[] {
    return ids.map(id => {
        const template = AUTOMATION_TEMPLATES.find(item => item.id === id);
        if (!template) throw new Error(`The automation template "${id}" does not exist.`);
        return { ...structuredClone(template.definition), version: AUTOMATION_FORMAT_VERSION, id: slugId(template.definition.name) };
    });
}

function definition(value: Omit<AutomationDefinition, 'id' | 'version'>): AutomationDefinition {
    return { ...value, version: AUTOMATION_FORMAT_VERSION, id: slugId(value.name) };
}

export const BUILT_IN_BLUEPRINTS: readonly Blueprint[] = [
    {
        version: BLUEPRINT_FORMAT_VERSION,
        id: 'ticket-to-pull-request',
        name: 'Ticket to pull request',
        description:
            'The complete line. A task with the label "agent" starts an agent. The agent opens a pull request, fixes failed CI, answers review comments, and resolves conflicts. After the merge, the task closes and the worktree goes away.',
        automations: fromTemplates(['start-tasks', 'warn-overlap', 'open-pull-request', 'fix-ci', 'address-comments', 'resolve-conflicts', 'clean-up-merged'])
    },
    {
        version: BLUEPRINT_FORMAT_VERSION,
        id: 'keep-pull-requests-green',
        name: 'Keep pull requests green',
        description:
            'You start the agents. The agents keep their pull requests ready to merge: they fix failed CI, answer review comments, and resolve conflicts.',
        automations: fromTemplates(['warn-overlap', 'fix-ci', 'address-comments', 'resolve-conflicts'])
    },
    {
        version: BLUEPRINT_FORMAT_VERSION,
        id: 'review-desk',
        name: 'Review desk',
        description:
            'The agents do not change code. Each weekday morning, an agent reviews the open pull requests, and a different agent writes a summary of the changes. The answers go into the Scratch Pad.',
        automations: [
            definition({
                name: 'Morning review',
                description: 'Each weekday morning, an agent reads the open pull requests and writes a review note for each one.',
                trigger: { type: 'schedule', days: [1, 2, 3, 4, 5], time: '08:30' },
                actions: [
                    {
                        type: 'runHeadless',
                        prompt: 'List the open pull requests of {{repo}} with `gh pr list --state open --json number,title,author,isDraft,url`. For each pull request that is not a draft, read the diff with `gh pr diff <number>`. Write a short note for each one: the risk, the questions to ask the author, and what to test. Today is {{date}}.',
                        saveNote: true
                    }
                ],
                limits: { approval: 'auto', maxRunsPerTarget: 1, maxRunning: 1 }
            }),
            ...fromTemplates(['daily-summary'])
        ]
    },
    {
        version: BLUEPRINT_FORMAT_VERSION,
        id: 'stay-informed',
        name: 'Stay informed',
        description: 'ShipWarden tells you when an agent waits for you, when CI fails, and when the plan usage is high. No automation changes code.',
        automations: [
            definition({
                name: 'Tell me when an agent waits',
                trigger: { type: 'agent.needsInput', idleFor: 5 },
                actions: [{ type: 'notify', title: 'An agent is waiting', body: '{{agent.summary}}' }],
                limits: { approval: 'auto', maxRunsPerTarget: 10, maxRunning: 2 }
            }),
            definition({
                name: 'Tell me when CI fails',
                trigger: { type: 'ci.failed' },
                actions: [{ type: 'notify', title: 'CI failed on #{{pr.number}}', body: '{{pr.title}}' }],
                limits: { approval: 'auto', maxRunsPerTarget: 10, maxRunning: 2 }
            }),
            definition({
                name: 'Tell me when the plan usage is high',
                trigger: { type: 'usage.threshold', percent: 80 },
                actions: [{ type: 'notify', title: 'Plan usage at {{usage.percent}}%', body: '{{usage.summary}}' }],
                limits: { approval: 'auto', maxRunsPerTarget: 10, maxRunning: 2 }
            })
        ]
    }
];

/** Finds a built-in blueprint by its ID or its name. The case of the name does not matter. */
export function findBlueprint(wanted: string): Blueprint | undefined {
    const text = wanted.trim().toLowerCase();
    return BUILT_IN_BLUEPRINTS.find(item => item.id === text || item.name.toLowerCase() === text);
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Export and import                                                                                                  */
/* ------------------------------------------------------------------------------------------------------------------ */

/**
 * Returns the JSON text of a blueprint with these automations. The text contains only the portable part of each
 * automation: no paths, no IDs of this Mac, no secrets, and no status. Throws an `AutomationError` for a wrong value.
 */
export function exportBlueprint(meta: { name: string; description?: string }, automations: readonly AutomationDefinition[]): string {
    const name = cleanName(meta.name);
    if (automations.length === 0) throw new AutomationError('Select one automation or more for the blueprint.');
    if (automations.length > MAX_BLUEPRINT_AUTOMATIONS) {
        throw new AutomationError(`A blueprint can have ${MAX_BLUEPRINT_AUTOMATIONS} automations or fewer.`);
    }
    const description = meta.description?.trim().slice(0, MAX_DESCRIPTION_LENGTH);
    const blueprint = {
        kind: BLUEPRINT_KIND,
        version: BLUEPRINT_FORMAT_VERSION,
        id: slugId(name),
        name,
        ...(description ? { description } : {}),
        automations: automations.map(portableDefinition)
    };
    return `${JSON.stringify(blueprint, null, 2)}\n`;
}

/** The JSON text of a blueprint, for example of a built-in blueprint. */
export function blueprintText(blueprint: Blueprint): string {
    return exportBlueprint(blueprint, blueprint.automations);
}

/** True when the text is the JSON of a blueprint, not of one automation. The check does not read the full text. */
export function isBlueprintText(source: string): boolean {
    return new RegExp(`"kind"\\s*:\\s*"${BLUEPRINT_KIND.replace(/\./g, '\\.')}"`).test(source);
}

/**
 * Reads a blueprint: a JSON text, or a value that is parsed already. Each automation must be valid. Throws an
 * `AutomationError` with a message for the user.
 */
export function parseBlueprint(source: unknown): Blueprint {
    let value = source;
    if (typeof source === 'string') {
        try {
            value = JSON.parse(source);
        } catch {
            throw new AutomationError('The text is not valid JSON.');
        }
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AutomationError('The JSON text must be one object.');
    const raw = value as Record<string, unknown>;
    if (raw.kind !== BLUEPRINT_KIND) throw new AutomationError(`This JSON text is not a ShipWarden blueprint. Its "kind" must be "${BLUEPRINT_KIND}".`);
    const version = raw.version === undefined ? BLUEPRINT_FORMAT_VERSION : raw.version;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw new AutomationError('The "version" field must be a whole number.');
    if (version > BLUEPRINT_FORMAT_VERSION) {
        throw new AutomationError(
            `This blueprint has format version ${version}. This ShipWarden reads version ${BLUEPRINT_FORMAT_VERSION}. Update ShipWarden.`
        );
    }
    const name = cleanName(raw.name);
    if (!Array.isArray(raw.automations) || raw.automations.length === 0) throw new AutomationError('The blueprint has no automations.');
    if (raw.automations.length > MAX_BLUEPRINT_AUTOMATIONS) {
        throw new AutomationError(`A blueprint can have ${MAX_BLUEPRINT_AUTOMATIONS} automations or fewer. This one has ${raw.automations.length}.`);
    }
    const automations = raw.automations.map((item, index) => {
        try {
            return portableDefinition(normalizeDefinition(item));
        } catch (error) {
            const label = typeof (item as { name?: unknown })?.name === 'string' ? ` ("${(item as { name: string }).name}")` : '';
            throw new AutomationError(`Automation ${index + 1}${label}: ${error instanceof Error ? error.message : String(error)}`);
        }
    });
    const description = typeof raw.description === 'string' ? raw.description.trim().slice(0, MAX_DESCRIPTION_LENGTH) : '';
    return {
        version: BLUEPRINT_FORMAT_VERSION,
        id: isAutomationId(raw.id) ? raw.id : slugId(name),
        name,
        ...(description ? { description } : {}),
        automations
    };
}

function cleanName(value: unknown): string {
    const name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
    if (!name || name.length > MAX_NAME_LENGTH) throw new AutomationError(`The blueprint needs a name of 1 to ${MAX_NAME_LENGTH} characters.`);
    return name;
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Apply                                                                                                              */
/* ------------------------------------------------------------------------------------------------------------------ */

export interface BlueprintOptions {
    /**
     * The factory that gets the automations: its ID. Its pull request and agent automations then act on the
     * repositories of the factory. Undefined: the automations are in no factory.
     */
    factory?: string;
    /**
     * Without a factory: the repositories of the automations (empty: all repositories for the pull request and agent
     * triggers). With a factory: its repositories. A task or schedule automation uses the first one.
     */
    repos?: readonly string[];
    /** True: each run of each new automation waits for the approval of the user. */
    careful?: boolean;
    /** The automations of the blueprint to use: their IDs or their names. Undefined: all. */
    only?: readonly string[];
    /** The status of the new automations. An automation with a problem is always "off". */
    status?: Exclude<AutomationStatus, 'on'>;
}

/** One automation of a blueprint, and what an apply does with it. */
export interface BlueprintItem {
    definition: AutomationDefinition;
    /** The automation to save: a new automation, or an automation that exists and joins the factory. */
    automation?: Automation;
    /** True when `automation` exists already. The factory shares it, and the apply changes only its factories. */
    shared?: boolean;
    /** Why the apply skips the item. */
    skipped?: string;
    /** The values that the automation needs before it can run, for example a task collection. */
    problems: string[];
}

/** True when the automation has the name or the ID of `wanted`. */
function matches(definition: Pick<AutomationDefinition, 'id' | 'name'>, wanted: string): boolean {
    const text = wanted.trim().toLowerCase();
    return definition.id === text || definition.name.toLowerCase() === text;
}

/**
 * Returns what an apply of the blueprint does. An automation with the same name and the same trigger as an automation
 * that exists is not created again, so a second apply makes no copies:
 * - With a factory, the factory shares the automation that exists. A change of it changes it in all its factories.
 * - Without a factory, the apply skips it.
 * Throws an `AutomationError` for a name in `only` that the blueprint does not have.
 */
export function planBlueprint(
    blueprint: Blueprint,
    existing: readonly Automation[],
    knownRepos: readonly string[],
    options: BlueprintOptions = {}
): BlueprintItem[] {
    const missing = (options.only ?? []).filter(wanted => !blueprint.automations.some(item => matches(item, wanted)));
    if (missing.length > 0) {
        throw new AutomationError(
            `The blueprint "${blueprint.name}" has no automation "${missing.join('", "')}". Its automations are: ${blueprint.automations.map(item => item.name).join(', ')}.`
        );
    }
    const taken = new Set(existing.map(item => item.id));
    const repos = [...new Set(options.repos ?? [])];
    const factory = options.factory;
    return blueprint.automations
        .filter(item => !options.only || options.only.some(wanted => matches(item, wanted)))
        .map((definition): BlueprintItem => {
            const same = existing.find(item => item.name.toLowerCase() === definition.name.toLowerCase() && item.trigger.type === definition.trigger.type);
            if (same && !factory) return { definition, skipped: `The automation "${same.name}" exists already.`, problems: [] };
            if (same && factory) {
                const joined = withFactory(same, factory, true);
                if (!joined) return { definition, skipped: `The automation "${same.name}" is in this factory already.`, problems: [] };
                return { definition, automation: joined, shared: true, problems: [] };
            }
            const id = uniqueId(definition.name, taken);
            taken.add(id);
            // In a factory, a pull request or agent automation gets its repositories from the factory.
            const usesRepos = repos.length > 0 && (factory ? needsRepo(definition) : actsOnWorktrees(definition.trigger) || needsRepo(definition));
            const draft: Automation = {
                ...structuredClone(definition),
                id,
                limits: options.careful ? { ...definition.limits, approval: 'ask' } : { ...definition.limits },
                status: options.status ?? 'dry-run',
                binding: { ...(usesRepos ? { repos: factory ? repos.slice(0, 1) : repos } : {}), ...(factory ? { factories: [factory] } : {}) }
            };
            const problems = bindingProblems(draft, knownRepos);
            return { definition, automation: problems.length > 0 ? { ...draft, status: 'off' } : draft, problems };
        });
}

/** The factory of an apply: a factory that exists, or a new factory. */
export type FactoryTarget = { id: string; addRepos?: readonly string[] } | { name: string; description?: string; repos: readonly string[] };

/**
 * Returns the factory of an apply, and the new list of factories when it changes: a new factory, or new repositories
 * for a factory that exists. Throws an `AutomationError` for an unknown factory, or a repository in a different factory.
 */
export function prepareFactory(target: FactoryTarget, factories: readonly Factory[]): { factory: Factory; factories?: Factory[] } {
    if ('id' in target) {
        const found = factories.find(item => item.id === target.id);
        if (!found)
            throw new AutomationError(`No factory has the ID "${target.id}". The factories are: ${factories.map(item => item.name).join(', ') || 'none'}.`);
        const added = (target.addRepos ?? []).filter(repo => !found.repos.includes(repo));
        if (added.length === 0) {
            requireRepos(found);
            return { factory: found };
        }
        const factory = { ...found, repos: [...found.repos, ...added] };
        return { factory, factories: checkFactories(factories.map(item => (item.id === found.id ? factory : item))) };
    }
    const factory = normalizeFactory({
        id: newFactoryId(target.name, factories),
        name: target.name,
        description: target.description,
        repos: [...target.repos]
    });
    requireRepos(factory);
    return { factory, factories: checkFactories([...factories, factory]) };
}
