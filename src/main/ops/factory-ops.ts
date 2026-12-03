import { basename } from 'path';
import { AUTOMATION_TEMPLATES, AutomationError, type Automation } from '@shared/automations';
import {
    BUILT_IN_BLUEPRINTS,
    blueprintText,
    exportBlueprint,
    factoryMap,
    findBlueprint,
    offTheLine,
    parseBlueprint,
    planBlueprint,
    type Blueprint,
    type StationState
} from '@shared/blueprints';
import { CliError } from '../cli/cli-server';
import { findRepo, type OpCall, type OpHandler } from './ops-runner';

const STATE_TEXT: Record<StationState, string> = {
    on: 'on',
    'dry-run': 'dry run',
    setup: 'needs setup',
    off: 'off',
    missing: 'GAP'
};

/** Runs a function of the blueprint module and turns its `AutomationError` into a CLI error. */
function checked<T>(work: () => T): T {
    try {
        return work();
    } catch (error) {
        if (error instanceof AutomationError) throw new CliError('badRequest', error.message);
        throw error;
    }
}

/** The blueprint of the call: a built-in blueprint, or the JSON of a blueprint. */
function blueprintOf(call: OpCall): Blueprint {
    const name = call.text('blueprint');
    const json = call.input.json;
    if (name && json !== undefined) throw new CliError('badRequest', 'Give "blueprint" or "json", not both.');
    if (json !== undefined) return checked(() => parseBlueprint(json));
    if (!name) throw new CliError('badRequest', `Give a built-in blueprint or the JSON of a blueprint. The built-in blueprints are: ${builtInNames()}.`);
    const found = findBlueprint(name);
    if (!found) throw new CliError('notFound', `No built-in blueprint has the ID or name "${name}". The built-in blueprints are: ${builtInNames()}.`);
    return found;
}

function builtInNames(): string {
    return BUILT_IN_BLUEPRINTS.map(item => `${item.id} ("${item.name}")`).join(', ');
}

/** Finds the automations with these IDs or names. Throws for a name that no automation has. */
function automationsNamed(all: readonly Automation[], wanted: readonly string[]): Automation[] {
    return wanted.map(item => {
        const found = all.find(automation => automation.id === item || automation.name.toLowerCase() === item.trim().toLowerCase());
        if (!found) throw new CliError('notFound', `No automation has the ID or name "${item}". Use automation.list to get the IDs.`);
        return found;
    });
}

export const FACTORY_OPS: Record<string, OpHandler> = {
    async 'factory.map'(call) {
        const automations = (await call.service.automations.list()).automations;
        const map = factoryMap(automations, await call.repos());
        const stations = map.map(view => ({
            station: view.station.id,
            label: view.station.label,
            state: view.state,
            automations: view.automations.map(item => ({ id: item.id, name: item.name, status: item.status })),
            ...(view.state === 'missing' ? { suggestion: view.station.suggestion } : {})
        }));
        const others = offTheLine(automations).map(item => ({ id: item.id, name: item.name, status: item.status }));
        const lines = map.map((view, index) => {
            const names = view.automations.map(item => `${item.name} [${item.status}]`).join(', ');
            const template = AUTOMATION_TEMPLATES.find(item => item.id === view.station.suggestion);
            const detail = view.state === 'missing' ? `${view.station.description} Template that fills it: "${template?.name}".` : names;
            return `${index + 1}. ${view.station.label} (${STATE_TEXT[view.state]}): ${detail}`;
        });
        if (others.length > 0) lines.push('', `Not on the line: ${others.map(item => `${item.name} [${item.status}]`).join(', ')}`);
        const gaps = map.filter(view => view.state === 'missing').length;
        lines.push(
            '',
            gaps > 0 ? `${gaps} of ${map.length} stations have no automation. Use blueprint.list for sets of automations.` : 'Each station has an automation.'
        );
        return { message: lines.join('\n'), stations, others };
    },

    async 'blueprint.list'() {
        const blueprints = BUILT_IN_BLUEPRINTS.map(item => ({
            id: item.id,
            name: item.name,
            description: item.description,
            automations: item.automations.map(automation => automation.name)
        }));
        const lines = blueprints.flatMap(item => [`${item.id}  ${item.name}`, `  ${item.description}`, `  Automations: ${item.automations.join(', ')}`, '']);
        return { message: lines.join('\n').trimEnd(), blueprints };
    },

    async 'blueprint.get'(call) {
        const blueprint = blueprintOf(call);
        return { message: blueprintText(blueprint).trimEnd(), blueprint };
    },

    async 'blueprint.apply'(call) {
        const blueprint = blueprintOf(call);
        const knownRepos = await call.repos();
        const repos = ((call.input.repo as string[] | undefined) ?? []).map(item => {
            const repo = findRepo(knownRepos, item);
            if (!repo) throw new CliError('notFound', `No project of ShipWarden has the repository "${item}".`);
            return repo;
        });
        const existing = (await call.service.automations.list()).automations;
        const only = call.input.only as string[] | undefined;
        const status = call.text('status') === 'off' ? 'off' : 'dry-run';
        const items = checked(() => planBlueprint(blueprint, existing, knownRepos, { repos, careful: call.flag('careful') === true, only, status }));
        const created = items.filter(item => item.automation);
        const skipped = items.filter(item => item.skipped);
        if (created.length === 0) {
            throw new CliError('badRequest', `ShipWarden has all automations of "${blueprint.name}" already. ${skipped.map(item => item.skipped).join(' ')}`);
        }
        const where = repos.length > 0 ? ` in ${repos.map(repo => basename(repo)).join(', ')}` : '';
        await call.approve(
            [
                `Create ${created.length} automations from the blueprint "${blueprint.name}"${where} (${status}): ${created.map(item => item.definition.name).join(', ')}.`,
                skipped.length > 0 ? `Skip: ${skipped.map(item => item.definition.name).join(', ')}.` : ''
            ]
                .filter(Boolean)
                .join(' ')
        );
        const saved: Automation[] = [];
        for (const item of created) {
            try {
                saved.push(await call.service.automations.save(item.automation));
            } catch (error) {
                throw new CliError(
                    'failed',
                    `Created ${saved.length} automations, then "${item.definition.name}" failed: ${error instanceof Error ? error.message : String(error)}`
                );
            }
        }
        const lines = [`Created ${saved.length} automations from "${blueprint.name}".`];
        for (const item of items) {
            const automation = saved.find(other => other.id === item.automation?.id);
            if (automation)
                lines.push(`- ${automation.name} (${automation.id}) [${automation.status}]${item.problems.length > 0 ? `: ${item.problems.join(' ')}` : ''}`);
            else lines.push(`- ${item.definition.name}: skipped. ${item.skipped}`);
        }
        if (saved.some(item => item.status === 'dry-run'))
            lines.push('', 'A dry run records what it would do, and does nothing. Use automation.status to turn an automation on.');
        return {
            message: lines.join('\n'),
            created: saved.map(item => ({ id: item.id, name: item.name, status: item.status })),
            skipped: skipped.map(item => item.definition.name),
            problems: Object.fromEntries(items.filter(item => item.automation && item.problems.length > 0).map(item => [item.automation?.id, item.problems]))
        };
    },

    async 'blueprint.export'(call) {
        const all = (await call.service.automations.list()).automations;
        const wanted = call.input.automation as string[] | undefined;
        const automations = wanted ? automationsNamed(all, wanted) : all.filter(item => item.status !== 'off');
        if (automations.length === 0) throw new CliError('badRequest', 'No automation is "on" or "dry-run". Give the automations with "automation".');
        const text = checked(() => exportBlueprint({ name: call.text('name') ?? '', description: call.text('description') }, automations));
        return { message: text.trimEnd(), blueprint: JSON.parse(text) as unknown };
    }
};
