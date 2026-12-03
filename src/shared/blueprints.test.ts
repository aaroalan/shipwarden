import { describe, expect, it } from 'vitest';
import { normalizeDefinition, type Automation } from './automations';
import {
    BUILT_IN_BLUEPRINTS,
    STATIONS,
    exportBlueprint,
    factoryMap,
    findBlueprint,
    isBlueprintText,
    offTheLine,
    parseBlueprint,
    planBlueprint,
    prepareFactory,
    stationByTrigger,
    stationOf,
    withStation
} from './blueprints';

const automation = (change: Partial<Automation>): Automation => ({
    version: 1,
    id: 'fix-ci',
    name: 'Fix CI',
    trigger: { type: 'ci.failed' },
    actions: [{ type: 'sendToAgent', prompt: 'Fix it' }],
    limits: { approval: 'auto', maxRunsPerTarget: 3, maxRunning: 2 },
    status: 'on',
    binding: {},
    ...change
});

describe('the built-in blueprints', () => {
    it('have valid automations with unique IDs', () => {
        for (const blueprint of BUILT_IN_BLUEPRINTS) {
            for (const item of blueprint.automations) expect(normalizeDefinition(item)).toEqual(item);
            expect(new Set(blueprint.automations.map(item => item.id)).size).toBe(blueprint.automations.length);
            expect(parseBlueprint(exportBlueprint(blueprint, blueprint.automations))).toEqual(blueprint);
        }
    });

    it('fill each station with "Ticket to pull request"', () => {
        const blueprint = findBlueprint('ticket-to-pull-request');
        expect(STATIONS.map(station => blueprint?.automations.some(item => stationOf(item) === station.id))).toEqual(STATIONS.map(() => true));
        expect(findBlueprint('STAY INFORMED')?.id).toBe('stay-informed');
    });
});

describe('the factory map', () => {
    it('puts each automation on its station', () => {
        expect(stationOf({ trigger: { type: 'task.new' }, actions: [] })).toBe('intake');
        expect(stationOf({ trigger: { type: 'schedule', days: [1], time: '09:00' }, actions: [{ type: 'startAgent', prompt: 'x' }] })).toBe('intake');
        expect(stationOf({ trigger: { type: 'schedule', days: [1], time: '09:00' }, actions: [{ type: 'notify', title: 'x' }] })).toBeUndefined();
        expect(stationOf({ trigger: { type: 'manual', entity: 'task' }, actions: [{ type: 'queueTask' }] })).toBe('intake');
        expect(stationOf({ trigger: { type: 'pr.merged' }, actions: [] })).toBe('cleanup');
    });

    it('lets the "station" field win over the trigger', () => {
        const notify = automation({ actions: [{ type: 'notify', title: 'CI failed' }] });
        expect(stationOf(notify)).toBe('ci');
        expect(stationOf({ ...notify, station: 'none' })).toBeUndefined();
        const moved: Automation = { ...notify, station: 'review' };
        expect(stationOf(moved)).toBe('review');
        expect(stationByTrigger(moved)).toBe('ci');
        const daily = automation({ trigger: { type: 'schedule', days: [1], time: '08:00' }, actions: [{ type: 'notify', title: 'x' }], station: 'review' });
        expect(factoryMap([daily], []).find(view => view.station.id === 'review')?.automations).toEqual([daily]);
        expect(offTheLine([{ ...daily, station: 'none' }])).toHaveLength(1);
    });

    it('moves an automation to a station, and removes the field when the trigger selects the same station', () => {
        const fix = automation({});
        expect(withStation(fix, 'ci')).toBeUndefined();
        const moved = withStation(fix, 'review');
        expect(moved?.station).toBe('review');
        expect(moved && withStation(moved, 'ci')).not.toHaveProperty('station');
        expect(moved && withStation(moved, 'auto')).not.toHaveProperty('station');
        expect(withStation(fix, 'none')?.station).toBe('none');
        const daily = automation({ trigger: { type: 'schedule', days: [1], time: '08:00' }, actions: [{ type: 'notify', title: 'x' }] });
        expect(withStation(daily, 'none')).toBeUndefined();
    });

    it('keeps the station in the file and in an export, and refuses a wrong one', () => {
        expect(normalizeDefinition({ ...automation({}), station: 'merge' }).station).toBe('merge');
        expect(normalizeDefinition(automation({})).station).toBeUndefined();
        expect(() => normalizeDefinition({ ...automation({}), station: 'deploy' })).toThrow('The "station" field must be one of: intake, build');
        expect(parseBlueprint(exportBlueprint({ name: 'X' }, [automation({ station: 'none' })])).automations[0].station).toBe('none');
    });

    it('gives each station a state', () => {
        const map = factoryMap(
            [
                automation({}),
                automation({ id: 'b', name: 'Comments', trigger: { type: 'pr.comment' }, status: 'dry-run' }),
                automation({ id: 'c', name: 'Conflicts', trigger: { type: 'pr.conflict' }, status: 'off' }),
                automation({ id: 'd', name: 'Tasks', trigger: { type: 'task.new' }, actions: [{ type: 'queueTask' }], status: 'on' }),
                automation({ id: 'e', name: 'Daily', trigger: { type: 'schedule', days: [1], time: '08:00' }, actions: [{ type: 'notify', title: 'Hi' }] })
            ],
            ['/r/app']
        );
        expect(Object.fromEntries(map.map(view => [view.station.id, view.state]))).toEqual({
            intake: 'setup',
            build: 'missing',
            pullRequest: 'missing',
            ci: 'on',
            review: 'dry-run',
            merge: 'off',
            cleanup: 'missing'
        });
        expect(offTheLine([automation({ id: 'e', trigger: { type: 'manual', entity: 'none' }, actions: [{ type: 'notify', title: 'x' }] })])).toHaveLength(1);
    });
});

describe('export and import', () => {
    it('writes only the portable parts', () => {
        const text = exportBlueprint({ name: '  Our   line ', description: 'For the team.' }, [
            automation({
                binding: { repos: ['/Users/me/app'], secrets: { TOKEN: 'x' } },
                actions: [{ type: 'postMessage', connectionId: 'c1', channel: { id: 'ch' }, message: 'Hi' }]
            })
        ]);
        expect(isBlueprintText(text)).toBe(true);
        expect(text).not.toMatch(/\/Users\/me|binding|status|connectionId/);
        const blueprint = parseBlueprint(text);
        expect(blueprint).toMatchObject({ id: 'our-line', name: 'Our line', description: 'For the team.' });
        expect(blueprint.automations[0].actions[0]).toEqual({ type: 'postMessage', channel: { id: 'ch' }, message: 'Hi' });
    });

    it('rejects a wrong file with a clear reason', () => {
        expect(() => parseBlueprint('nope')).toThrow('not valid JSON');
        expect(() => parseBlueprint({ kind: 'shipwarden.automation' })).toThrow('not a ShipWarden blueprint');
        expect(() => parseBlueprint({ kind: 'shipwarden.blueprint', name: 'X', version: 9, automations: [] })).toThrow('Update ShipWarden');
        expect(() => parseBlueprint({ kind: 'shipwarden.blueprint', name: 'X', automations: [] })).toThrow('has no automations');
        expect(() => parseBlueprint({ kind: 'shipwarden.blueprint', name: 'X', automations: [{ name: 'Bad', trigger: { type: 'nope' } }] })).toThrow(
            'Automation 1 ("Bad"):'
        );
        expect(() => exportBlueprint({ name: 'X' }, [])).toThrow('Select one automation or more');
        expect(isBlueprintText('{"kind": "shipwarden.automation"}')).toBe(false);
    });
});

describe('planBlueprint', () => {
    const blueprint = findBlueprint('review-desk');
    if (!blueprint) throw new Error('The test needs "review-desk".');

    it('binds the repositories only where the automation uses them', () => {
        const items = planBlueprint(findBlueprint('stay-informed') ?? blueprint, [], ['/r/app'], { repos: ['/r/app'] });
        expect(items.map(item => item.automation?.binding)).toEqual([{ repos: ['/r/app'] }, { repos: ['/r/app'] }, {}]);
    });

    it('turns an automation with a problem off, and gives free IDs', () => {
        const items = planBlueprint(blueprint, [automation({ id: 'morning-review', name: 'Other' })], ['/r/app']);
        expect(items[0].automation).toMatchObject({ id: 'morning-review-2', status: 'off' });
        expect(items[0].problems).toEqual(['Select a repository.']);
        const bound = planBlueprint(blueprint, [], ['/r/app'], { repos: ['/r/app'], status: 'off', careful: true });
        expect(bound[0].automation).toMatchObject({ status: 'off', limits: { approval: 'ask' }, binding: { repos: ['/r/app'] } });
        expect(bound[0].problems).toEqual([]);
    });

    it('in a factory, shares an automation that exists and binds only the task and schedule repositories', () => {
        const existing = automation({
            id: 'daily',
            name: 'Daily summary',
            trigger: { type: 'schedule', days: [1], time: '08:00' },
            binding: { factories: ['other'] }
        });
        const items = planBlueprint(blueprint, [existing], ['/r/app', '/r/api'], { factory: 'team', repos: ['/r/app', '/r/api'] });
        expect(items[0].automation?.binding).toEqual({ repos: ['/r/app'], factories: ['team'] });
        expect(items[1]).toMatchObject({ shared: true, automation: { id: 'daily', binding: { factories: ['other', 'team'] } } });
        const green = planBlueprint(findBlueprint('keep-pull-requests-green') ?? blueprint, [], ['/r/app'], { factory: 'team', repos: ['/r/app'] });
        expect(green.map(item => item.automation?.binding)).toEqual(green.map(() => ({ factories: ['team'] })));
    });

    it('prepares a new factory, or adds repositories to a factory that exists', () => {
        const made = prepareFactory({ name: 'Team API', repos: ['/r/api'] }, []);
        expect(made.factory).toEqual({ id: 'team-api', name: 'Team API', repos: ['/r/api'] });
        const grown = prepareFactory({ id: 'team-api', addRepos: ['/r/web', '/r/api'] }, made.factories ?? []);
        expect(grown.factory.repos).toEqual(['/r/api', '/r/web']);
        expect(prepareFactory({ id: 'team-api' }, made.factories ?? []).factories).toBeUndefined();
        expect(() => prepareFactory({ name: 'Other', repos: ['/r/api'] }, made.factories ?? [])).toThrow('is in the factory "Team API" already');
        expect(() => prepareFactory({ name: 'Other', repos: [] }, [])).toThrow('Select one repository or more for the factory "Other".');
    });

    it('skips an automation that exists, and selects automations by name', () => {
        const items = planBlueprint(blueprint, [automation({ name: 'daily summary', trigger: { type: 'schedule', days: [1], time: '08:00' } })], []);
        expect(items[1]).toMatchObject({ skipped: 'The automation "daily summary" exists already.' });
        expect(planBlueprint(blueprint, [], [], { only: ['morning review'] })).toHaveLength(1);
    });
});
