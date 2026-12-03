import { useId, useState, type ReactNode } from 'react';
import { Factory as FactoryIcon, MoreHorizontal, Plus, X } from 'lucide-react';
import { AUTOMATION_TEMPLATES, bindingProblems, type Automation, type AutomationList } from '@shared/automations';
import { STATIONS, factoryMap, prepareFactory, stationByTrigger, stationOf, withStation, type StationId } from '@shared/blueprints';
import { automationsOf, checkFactories, factoryOfRepo, leaveFactory, removeFactory, requireRepos, withFactory, type Factory } from '@shared/factories';
import { confirmDialog } from '../components/ConfirmDialog';
import { showContextMenu } from '../components/ContextMenu';
import { Button, Card, CardBody, CardFooter, CardHeader, Chip, cx, Field, IconButton, Input, TextArea } from '../components/ui';
import { SettingsRow } from '../components/settings-ui';
import { errorText } from '../util';
import { RepoTags } from './AutomationEditor';
import { saveAutomation, saveFactories } from './automation-queries';

/** The words for the dot of an automation on the map. */
const DOT_TITLES: Record<'on' | 'dry-run' | 'setup' | 'off', string> = {
    on: 'On',
    'dry-run': 'Dry run: it records what it would do, and does nothing.',
    setup: 'Needs setup: it needs a value before it can run.',
    off: 'Off'
};

interface StationMapProps {
    automations: readonly Automation[];
    /** The repositories of all projects. */
    repos: readonly string[];
    /** Opens the menu of an automation on the map. Without an anchor, the menu opens at the pointer. */
    onMenu(automation: Automation, anchor?: Element): void;
    /** The "Add" button of an empty station. */
    onAdd(station: StationId, anchor: Element): void;
}

/**
 * The stations of one line in order, from a new task to the cleanup after the merge. A filled node is a station with
 * an automation. A hollow node is a gap. `shipwarden factory map` and the MCP tool factory_map give the same data.
 */
function StationMap({ automations, repos, onMenu, onAdd }: StationMapProps) {
    return (
        <ol className="factory-track">
            {factoryMap(automations, repos).map(view => {
                const set = view.automations.length > 0;
                return (
                    <li key={view.station.id} className={cx('factory-stop', set ? 'set' : 'gap')}>
                        <span className="factory-stop-node" aria-hidden="true" />
                        <span className="factory-stop-label" title={view.station.description}>
                            {view.station.label}
                        </span>
                        {set ? (
                            view.automations.map(automation => {
                                const dot = bindingProblems(automation, repos).length > 0 ? 'setup' : automation.status;
                                return (
                                    <button
                                        key={automation.id}
                                        type="button"
                                        className={cx('factory-stop-chip', `dot-${dot}`)}
                                        title={`${automation.name} (${DOT_TITLES[dot]}). Select to edit it, move it to a different station, or remove it from the factory.`}
                                        aria-haspopup="menu"
                                        onClick={event => onMenu(automation, event.currentTarget)}
                                        onContextMenu={event => {
                                            event.preventDefault();
                                            onMenu(automation);
                                        }}
                                    >
                                        <span className="automations-dot" aria-hidden="true" />
                                        <span className="factory-stop-name">{automation.name}</span>
                                    </button>
                                );
                            })
                        ) : (
                            <button
                                type="button"
                                className="factory-stop-add"
                                title={`Add an automation to the station "${view.station.label}". ${view.station.description}`}
                                onClick={event => onAdd(view.station.id, event.currentTarget)}
                            >
                                <Plus size={13} aria-hidden="true" />
                                Add
                            </button>
                        )}
                    </li>
                );
            })}
        </ol>
    );
}

interface FactoryFormProps {
    /** The factory to change. Undefined for a new factory. */
    factory?: Factory;
    factories: readonly Factory[];
    repos: string[];
    repoLabel(repo: string): string;
    onClose(): void;
    onSaved(factory: Factory): void;
}

/** Creates or changes a factory: its name, its description, and its repositories. */
function FactoryForm({ factory, factories, repos, repoLabel, onClose, onSaved }: FactoryFormProps) {
    const nameId = useId();
    const descriptionId = useId();
    const [name, setName] = useState(factory?.name ?? '');
    const [description, setDescription] = useState(factory?.description ?? '');
    const [chosen, setChosen] = useState<string[]>(factory?.repos ?? []);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string>();
    // A repository of a different factory is not a choice. A repository can be in one factory only.
    const choices = repos.filter(repo => {
        const owner = factoryOfRepo(factories, repo);
        return !owner || owner.id === factory?.id;
    });

    const save = async () => {
        setSaving(true);
        setError(undefined);
        try {
            if (factory) {
                const next: Factory = { ...factory, name: name.trim(), description: description.trim() || undefined, repos: chosen };
                requireRepos(next);
                await saveFactories(checkFactories(factories.map(item => (item.id === factory.id ? next : item))));
                onSaved(next);
            } else {
                const prepared = prepareFactory({ name, description, repos: chosen }, factories);
                if (prepared.factories) await saveFactories(prepared.factories);
                onSaved(prepared.factory);
            }
        } catch (err) {
            setError(errorText(err));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Card as="section" className="blueprint-card">
            <CardHeader
                icon={<FactoryIcon size={14} />}
                title={factory ? `Edit "${factory.name}"` : 'New factory'}
                description="A factory is a line of automations for one or more repositories. A repository can be in one factory only."
                actions={<IconButton label="Close" icon={<X size={14} />} onClick={onClose} />}
            />
            <CardBody className="blueprint-export-fields">
                <Field label="Name" htmlFor={nameId}>
                    <Input
                        id={nameId}
                        value={name}
                        maxLength={80}
                        autoFocus
                        placeholder="For example: Team API"
                        onChange={event => setName(event.target.value)}
                    />
                </Field>
                <Field label="Description" htmlFor={descriptionId}>
                    <TextArea id={descriptionId} rows={2} value={description} maxLength={1000} onChange={event => setDescription(event.target.value)} />
                </Field>
                <SettingsRow
                    label="Repositories"
                    description="Select one repository or more. The pull request and agent automations of the factory act only on these repositories. The repositories of a different factory are not in the list."
                >
                    <RepoTags repos={choices} selected={chosen} repoLabel={repoLabel} onChange={setChosen} />
                </SettingsRow>
                {error && <div className="form-error">{error}</div>}
            </CardBody>
            <CardFooter>
                <Button variant="ghost" disabled={saving} onClick={onClose}>
                    Cancel
                </Button>
                <Button variant="primary" disabled={saving || !name.trim() || chosen.length === 0} onClick={() => void save()}>
                    {factory ? 'Save' : 'Create factory'}
                </Button>
            </CardFooter>
        </Card>
    );
}

interface Props {
    list: AutomationList;
    /** The repositories of all projects. */
    repos: string[];
    repoLabel(repo: string): string;
    onOpen(automation: Automation): void;
    /** Opens the editor with a new automation from a template, in the factory when one is given. */
    onNewFromTemplate(templateId: string, factoryId?: string): void;
    onBlueprints(): void;
    /** Opens the export card. With a factory, the card starts with its name and its automations. */
    onExport(factory?: Factory): void;
    onNotice(message: string): void;
    onError(message: string): void;
    /** The card at the top, for example the blueprint gallery. */
    children?: ReactNode;
}

/**
 * The factories of the Automations view: a card for each factory with the map of its line, and a card for the
 * automations in no factory. `shipwarden factory …` and the MCP tools factory_* do the same.
 */
export function FactoriesSection({ list, repos, repoLabel, onOpen, onNewFromTemplate, onBlueprints, onExport, onNotice, onError, children }: Props) {
    /** The factory form: "new", the ID of a factory to edit, or undefined. */
    const [form, setForm] = useState<string>();
    const { automations, factories } = list;

    const act = async (work: () => Promise<void>) => {
        try {
            await work();
        } catch (err) {
            onError(errorText(err));
        }
    };

    /** The menu of an empty station: share an automation of a different factory, or make a new one from the template. */
    const addMenu = async (station: StationId, anchor: Element, factory: Factory) => {
        const template = AUTOMATION_TEMPLATES.find(item => item.id === STATIONS.find(other => other.id === station)?.suggestion);
        const shareable = automations.filter(automation => stationOf(automation) === station && !automation.binding.factories?.includes(factory.id));
        const choice = await showContextMenu(
            [
                ...shareable.map(automation => ({ id: `share:${automation.id}`, label: `Use "${automation.name}"` })),
                ...(shareable.length > 0 ? [{ type: 'separator' as const }] : []),
                ...(template ? [{ id: `new:${template.id}`, label: `New "${template.name}"…` }] : [])
            ],
            anchor
        );
        if (!choice) return;
        if (choice.startsWith('new:')) return onNewFromTemplate(choice.slice(4), factory.id);
        const automation = automations.find(item => item.id === choice.slice(6));
        const joined = automation && withFactory(automation, factory.id, true);
        if (!joined) return;
        await act(async () => {
            await saveAutomation(joined, joined.id);
            onNotice(`"${joined.name}" is in "${factory.name}" now. A change of it changes it in all its factories.`);
        });
    };

    /**
     * The menu of an automation on the map: edit it, move it to a different station, or remove it from this factory.
     * `shipwarden automation station` and `shipwarden factory update --removeAutomation` do the same.
     */
    const automationMenu = async (automation: Automation, factory: Factory, anchor?: Element) => {
        const now = stationOf(automation);
        const byTrigger = stationByTrigger(automation);
        const choice = await showContextMenu(
            [
                { id: 'edit', label: 'Edit…' },
                {
                    label: 'Move to station',
                    submenu: [
                        ...STATIONS.map(station => ({ id: `station:${station.id}`, label: station.label, enabled: station.id !== now })),
                        { type: 'separator' as const },
                        { id: 'station:none', label: 'No station', enabled: now !== undefined },
                        ...(automation.station
                            ? [
                                  {
                                      id: 'station:auto',
                                      label: `Station of the trigger (${STATIONS.find(item => item.id === byTrigger)?.label ?? 'none'})`
                                  }
                              ]
                            : [])
                    ]
                },
                { type: 'separator' },
                { id: 'leave', label: `Remove from "${factory.name}"`, danger: true }
            ],
            anchor
        );
        if (choice === 'edit') return onOpen(automation);
        if (choice?.startsWith('station:')) {
            const moved = withStation(automation, choice.slice(8) as StationId | 'none' | 'auto');
            if (!moved) return;
            const others = (automation.binding.factories ?? []).filter(id => id !== factory.id).length;
            const where = STATIONS.find(item => item.id === stationOf(moved))?.label;
            await act(async () => {
                await saveAutomation(moved, moved.id);
                onNotice(
                    `${where ? `"${moved.name}" is on ${where} now.` : `"${moved.name}" is on no station now.`}${
                        others > 0 ? ' The change applies in all its factories.' : ''
                    }`
                );
            });
            return;
        }
        if (choice !== 'leave') return;
        const left = leaveFactory(automation, factory.id);
        if (!left) return;
        const turnsOff = left.status === 'off' && automation.status !== 'off';
        if (turnsOff) {
            const ok = await confirmDialog({
                title: `Remove "${automation.name}" from "${factory.name}"?`,
                message:
                    'It is in no other factory, so it turns off. Else it would act on all repositories without a factory. The automation stays in All automations.',
                confirmLabel: 'Remove'
            });
            if (!ok) return;
        }
        await act(async () => {
            await saveAutomation(left, left.id);
            onNotice(`Removed "${automation.name}" from "${factory.name}".${turnsOff ? ' It is off now.' : ''}`);
        });
    };

    const moreMenu = async (factory: Factory, anchor: Element) => {
        const choice = await showContextMenu(
            [
                { id: 'edit', label: 'Edit' },
                { id: 'delete', label: 'Delete…', danger: true }
            ],
            anchor
        );
        if (choice === 'edit') setForm(factory.id);
        if (choice !== 'delete') return;
        const result = removeFactory(factory, factories, automations);
        const turnedOff = result.automations.filter(item => item.status === 'off' && automations.find(other => other.id === item.id)?.status !== 'off');
        const ok = await confirmDialog({
            title: `Delete "${factory.name}"?`,
            message:
                turnedOff.length > 0
                    ? `Its automations stay. These are in no other factory, so they turn off: ${turnedOff.map(item => item.name).join(', ')}.`
                    : 'Its automations stay.',
            confirmLabel: 'Delete',
            danger: true
        });
        if (!ok) return;
        await act(async () => {
            await saveFactories(result.factories);
            for (const automation of result.automations) await saveAutomation(automation, automation.id);
            onNotice(`Deleted the factory "${factory.name}".`);
        });
    };

    const editing = form && form !== 'new' ? factories.find(item => item.id === form) : undefined;

    return (
        <section className="automations-section" aria-labelledby="factories-title">
            <div className="automations-section-head">
                <div className="factory-section-title">
                    <h2 id="factories-title" className="automations-section-title">
                        Factories
                    </h2>
                    <span className="factory-section-description">
                        {factories.length === 0
                            ? 'A factory is a line of automations for one or more repositories. Start from a blueprint, or create a factory.'
                            : 'Automations in station order, for each repository'}
                    </span>
                </div>
                <div className="factory-map-actions">
                    <Button variant="ghost" onClick={onBlueprints}>
                        Blueprints
                    </Button>
                    <Button variant="ghost" className="factory-new" icon={<Plus size={14} />} onClick={() => setForm('new')}>
                        New factory
                    </Button>
                </div>
            </div>
            {children}
            {(form === 'new' || editing) && (
                <FactoryForm
                    key={form}
                    factory={editing}
                    factories={factories}
                    repos={repos}
                    repoLabel={repoLabel}
                    onClose={() => setForm(undefined)}
                    onSaved={factory => {
                        setForm(undefined);
                        onNotice(
                            editing ? `Saved "${factory.name}".` : `Created "${factory.name}". Add automations to its stations, or apply a blueprint to it.`
                        );
                    }}
                />
            )}
            {list.factoryError && <div className="form-error">{list.factoryError} The automations act as if there are no factories.</div>}
            <div className="factory-cards">
                {factories.map(factory => {
                    const own = automationsOf(factory, automations);
                    const set = factoryMap(own, repos).filter(view => view.automations.length > 0).length;
                    return (
                        <Card as="section" key={factory.id} className="factory-card" aria-label={factory.name}>
                            <CardHeader
                                level={3}
                                title={factory.name}
                                description={factory.description}
                                meta={
                                    <span className="factory-repos">
                                        {factory.repos.length > 0 ? (
                                            factory.repos.map(repo => (
                                                <Chip key={repo} mono>
                                                    {repoLabel(repo)}
                                                </Chip>
                                            ))
                                        ) : (
                                            <Chip
                                                tone="warning"
                                                title="Its repositories left ShipWarden. Until you add a repository with More › Edit, its automations act on no repository."
                                            >
                                                No repositories
                                            </Chip>
                                        )}
                                        <span className="factory-count">
                                            {set} of {STATIONS.length} stations set
                                        </span>
                                    </span>
                                }
                                actions={
                                    <>
                                        <Button variant="ghost" disabled={own.length === 0} onClick={() => onExport(factory)}>
                                            Export
                                        </Button>
                                        <IconButton
                                            label={`More for "${factory.name}"`}
                                            icon={<MoreHorizontal size={16} />}
                                            onClick={event => void moreMenu(factory, event.currentTarget)}
                                        />
                                    </>
                                }
                            />
                            <CardBody>
                                <StationMap
                                    automations={own}
                                    repos={repos}
                                    onMenu={(automation, anchor) => void automationMenu(automation, factory, anchor)}
                                    onAdd={(station, anchor) => void addMenu(station, anchor, factory)}
                                />
                            </CardBody>
                        </Card>
                    );
                })}
            </div>
        </section>
    );
}
