import { useId, useState } from 'react';
import { Copy, Download, LayoutTemplate, X } from 'lucide-react';
import { describeTrigger, type Automation } from '@shared/automations';
import { BUILT_IN_BLUEPRINTS, exportBlueprint, planBlueprint, prepareFactory, type Blueprint } from '@shared/blueprints';
import { automationsOf, factoryOfRepo, findFactory, newFactoryId, type Factory } from '@shared/factories';
import { pluralize } from '@shared/format';
import { Button, Card, CardBody, CardFooter, CardHeader, Checkbox, Field, IconButton, Input, Select, TextArea } from '../components/ui';
import { SettingsRow } from '../components/settings-ui';
import { errorText } from '../util';
import { RepoTags } from './AutomationEditor';
import { saveAutomation, saveFactories } from './automation-queries';

const api = window.shipwarden.automations;

interface GalleryProps {
    onUse(blueprint: Blueprint): void;
    onClose(): void;
}

/** The built-in blueprints. Each one is a set of automations that work together. */
export function BlueprintGallery({ onUse, onClose }: GalleryProps) {
    return (
        <Card as="section" className="blueprint-card">
            <CardHeader
                icon={<LayoutTemplate size={14} />}
                title="Start from a blueprint"
                description="A blueprint is a set of automations that work together. You select the repositories, and you read each automation before it runs."
                actions={<IconButton label="Close" icon={<X size={14} />} onClick={onClose} />}
            />
            <ul className="blueprint-list">
                {BUILT_IN_BLUEPRINTS.map(blueprint => (
                    <li key={blueprint.id} className="blueprint-row">
                        <div className="blueprint-row-text">
                            <span className="blueprint-row-name">{blueprint.name}</span>
                            <span className="blueprint-row-description">{blueprint.description}</span>
                            <span className="blueprint-row-meta">{blueprint.automations.map(item => item.name).join(' · ')}</span>
                        </div>
                        <Button onClick={() => onUse(blueprint)}>Use</Button>
                    </li>
                ))}
            </ul>
        </Card>
    );
}

interface ApplyProps {
    blueprint: Blueprint;
    /** True for a blueprint from a file or the clipboard. */
    imported: boolean;
    automations: readonly Automation[];
    factories: readonly Factory[];
    /** The repositories of all projects. */
    repos: string[];
    repoLabel(repo: string): string;
    /** Goes back to the gallery. Undefined for an imported blueprint. */
    onBack?(): void;
    onClose(): void;
    onApplied(result: AppliedBlueprint): void;
}

export interface AppliedBlueprint {
    /** The factory of the automations, or undefined for no factory. */
    factory?: Factory;
    created: Automation[];
    /** The automations that existed, and that the factory now shares. */
    shared: string[];
    skipped: string[];
    needsSetup: string[];
}

/** The target of the apply: a new factory, a factory that exists (its ID), or no factory. */
type Target = 'new' | 'none' | string;

/**
 * The second step of a blueprint: the user selects the factory, the automations, and the approval. The new automations
 * start as dry runs. `shipwarden blueprint apply` and the MCP tool blueprint_apply do the same.
 */
export function BlueprintApply({ blueprint, imported, automations, factories, repos, repoLabel, onBack, onClose, onApplied }: ApplyProps) {
    const nameId = useId();
    const [selected, setSelected] = useState<string[]>(() => blueprint.automations.map(item => item.id));
    const [target, setTarget] = useState<Target>('new');
    const [factoryName, setFactoryName] = useState(() => (findFactory(factories, blueprint.name) ? `${blueprint.name} 2` : blueprint.name));
    const [chosenRepos, setChosenRepos] = useState<string[]>([]);
    const [careful, setCareful] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string>();
    const existing = factories.find(item => item.id === target);
    const freeRepos = repos.filter(repo => !factoryOfRepo(factories, repo));
    // The preview uses the ID that the new factory will get.
    const factoryId = target === 'new' ? newFactoryId(factoryName.trim() || blueprint.name, factories) : existing?.id;
    /** A factory without repositories gets repositories in the apply. A factory needs one repository or more. */
    const addsRepos = !existing || existing.repos.length === 0;
    const factoryRepos = existing && existing.repos.length > 0 ? existing.repos : chosenRepos;
    const items = planBlueprint(blueprint, automations, repos, { factory: factoryId, repos: factoryRepos, careful });
    const toSave = items.filter(item => item.automation && selected.includes(item.definition.id));

    const create = async () => {
        setSaving(true);
        setError(undefined);
        const done: Automation[] = [];
        try {
            let factory: Factory | undefined;
            if (target !== 'none') {
                const prepared = prepareFactory(
                    existing ? { id: existing.id, addRepos: chosenRepos } : { name: factoryName, description: blueprint.description, repos: chosenRepos },
                    factories
                );
                if (prepared.factories) await saveFactories(prepared.factories);
                factory = prepared.factory;
            }
            const plan = planBlueprint(blueprint, automations, repos, { factory: factory?.id, repos: factory ? factory.repos : chosenRepos, careful });
            const chosen = plan.filter(item => item.automation && selected.includes(item.definition.id));
            for (const item of chosen) if (item.automation) done.push(await saveAutomation(item.automation, item.shared ? item.automation.id : undefined));
            onApplied({
                factory,
                created: done.filter(item => !chosen.find(other => other.automation?.id === item.id)?.shared),
                shared: chosen.filter(item => item.shared).map(item => item.definition.name),
                skipped: plan.filter(item => item.skipped).map(item => item.definition.name),
                needsSetup: chosen.filter(item => item.problems.length > 0).map(item => item.definition.name)
            });
        } catch (err) {
            setError(done.length > 0 ? `Saved ${pluralize(done.length, 'automation')}, then: ${errorText(err)}` : errorText(err));
        } finally {
            setSaving(false);
        }
    };

    const noteOf = (item: (typeof items)[number]): string | undefined => {
        if (item.skipped) return item.skipped;
        if (item.shared) return 'You have it already. The factory uses it, so a change of it changes all its factories.';
        if (item.problems.length > 0) return `Starts off. ${item.problems.join(' ')}`;
        return undefined;
    };

    return (
        <Card as="section" className="blueprint-card">
            <CardHeader
                icon={<LayoutTemplate size={14} />}
                title={imported ? `Import "${blueprint.name}"` : blueprint.name}
                description={blueprint.description ?? 'A set of automations from a different user. Read each automation before you turn it on.'}
                actions={<IconButton label="Close" icon={<X size={14} />} onClick={onClose} />}
            />
            <CardBody className="blueprint-export-fields">
                <SettingsRow
                    label="Factory"
                    description={
                        target === 'none'
                            ? 'The automations are in no factory. They act on the repositories that are in no factory.'
                            : existing
                              ? existing.repos.length > 0
                                  ? `The automations act on the repositories of "${existing.name}": ${existing.repos.map(repoLabel).join(', ')}.`
                                  : `"${existing.name}" has no repositories now. Select one or more.`
                              : 'A new factory. Its automations act only on its repositories.'
                    }
                    control={
                        <Select
                            aria-label="Factory"
                            value={target}
                            options={[
                                { value: 'new', label: 'New factory' },
                                ...factories.map(factory => ({ value: factory.id, label: factory.name })),
                                { value: 'none', label: 'No factory' }
                            ]}
                            onChange={setTarget}
                        />
                    }
                />
                {target === 'new' && (
                    <Field label="Name of the factory" htmlFor={nameId}>
                        <Input id={nameId} value={factoryName} maxLength={80} onChange={event => setFactoryName(event.target.value)} />
                    </Field>
                )}
                {addsRepos && (
                    <SettingsRow
                        label="Repositories"
                        description={
                            target !== 'none'
                                ? 'Select one repository or more for the factory. The repositories of a different factory are not in the list.'
                                : 'The pull request and agent automations act only on these repositories. A task or schedule automation uses the first one.'
                        }
                    >
                        <RepoTags repos={freeRepos} selected={chosenRepos} repoLabel={repoLabel} onChange={setChosenRepos} />
                    </SettingsRow>
                )}
            </CardBody>
            <CardBody>
                <ul className="blueprint-items">
                    {items.map(item => {
                        const note = noteOf(item);
                        return (
                            <li key={item.definition.id}>
                                <Checkbox
                                    checked={selected.includes(item.definition.id) && !item.skipped}
                                    disabled={!!item.skipped || saving}
                                    label={item.definition.name}
                                    description={
                                        <>
                                            {describeTrigger(item.definition.trigger)}
                                            {note && <span className={item.problems.length > 0 ? 'blueprint-item-note' : undefined}> · {note}</span>}
                                        </>
                                    }
                                    onChange={checked =>
                                        setSelected(current => (checked ? [...current, item.definition.id] : current.filter(id => id !== item.definition.id)))
                                    }
                                />
                            </li>
                        );
                    })}
                </ul>
            </CardBody>
            <CardBody>
                <SettingsRow
                    label="Ask before each run"
                    description="Each run of each new automation waits for your approval."
                    control={<Checkbox checked={careful} disabled={saving} aria-label="Ask before each run" onChange={setCareful} />}
                />
                {error && <div className="form-error">{error}</div>}
            </CardBody>
            <CardFooter>
                <span className="blueprint-footer-note">The new automations start as dry runs. They record what they would do, and do nothing.</span>
                {onBack && (
                    <Button variant="ghost" disabled={saving} onClick={onBack}>
                        Back
                    </Button>
                )}
                <Button
                    variant="primary"
                    disabled={
                        saving ||
                        (target === 'new' && !factoryName.trim()) ||
                        (target !== 'none' && addsRepos && chosenRepos.length === 0) ||
                        (toSave.length === 0 && target !== 'new')
                    }
                    onClick={() => void create()}
                >
                    {target === 'new' ? 'Create factory' : toSave.length === 0 ? 'Nothing to add' : `Add ${pluralize(toSave.length, 'automation')}`}
                </Button>
            </CardFooter>
        </Card>
    );
}

interface ExportProps {
    automations: readonly Automation[];
    /** The factory to export. The card starts with its name, its description, and its automations. */
    factory?: Factory;
    onClose(): void;
    onDone(message: string): void;
}

/**
 * Exports automations as one blueprint, so a different user can import them. The text has no paths, no secrets, and
 * no status. `shipwarden blueprint export` and the MCP tool blueprint_export give the same text.
 */
export function BlueprintExport({ automations, factory, onClose, onDone }: ExportProps) {
    const nameId = useId();
    const descriptionId = useId();
    const [name, setName] = useState(factory?.name ?? '');
    const [description, setDescription] = useState(factory?.description ?? '');
    const [selected, setSelected] = useState<string[]>(() =>
        (factory ? automationsOf(factory, automations) : automations.filter(item => item.status !== 'off')).map(item => item.id)
    );
    const [error, setError] = useState<string>();
    const chosen = automations.filter(item => selected.includes(item.id));

    const text = (): string => exportBlueprint({ name, description }, chosen);
    const run = async (work: () => Promise<void>) => {
        setError(undefined);
        try {
            await work();
        } catch (err) {
            setError(errorText(err));
        }
    };

    return (
        <Card as="section" className="blueprint-card">
            <CardHeader
                icon={<Download size={14} />}
                title={factory ? `Export "${factory.name}" as a blueprint` : 'Export a blueprint'}
                description="Put your automations in one file. A different user imports the file and selects their repositories. The file has no paths, no secrets, and no status."
                actions={<IconButton label="Close" icon={<X size={14} />} onClick={onClose} />}
            />
            <CardBody className="blueprint-export-fields">
                <Field label="Name" htmlFor={nameId}>
                    <Input
                        id={nameId}
                        value={name}
                        maxLength={80}
                        autoFocus
                        placeholder="For example: Team line"
                        onChange={event => setName(event.target.value)}
                    />
                </Field>
                <Field label="Description" htmlFor={descriptionId} hint="The user that imports the blueprint reads this text.">
                    <TextArea id={descriptionId} rows={2} value={description} maxLength={1000} onChange={event => setDescription(event.target.value)} />
                </Field>
            </CardBody>
            <CardBody>
                <ul className="blueprint-items">
                    {automations.map(automation => (
                        <li key={automation.id}>
                            <Checkbox
                                checked={selected.includes(automation.id)}
                                label={automation.name}
                                description={describeTrigger(automation.trigger)}
                                onChange={checked =>
                                    setSelected(current => (checked ? [...current, automation.id] : current.filter(id => id !== automation.id)))
                                }
                            />
                        </li>
                    ))}
                </ul>
                {error && <div className="form-error">{error}</div>}
            </CardBody>
            <CardFooter>
                <Button
                    icon={<Copy size={14} />}
                    disabled={!name.trim() || chosen.length === 0}
                    onClick={() =>
                        void run(async () => {
                            await navigator.clipboard.writeText(text());
                            onDone(`Copied the blueprint "${name.trim()}" with ${pluralize(chosen.length, 'automation')}.`);
                        })
                    }
                >
                    Copy
                </Button>
                <Button
                    variant="primary"
                    disabled={!name.trim() || chosen.length === 0}
                    onClick={() =>
                        void run(async () => {
                            if (await api.saveBlueprintFile(name, text())) {
                                onDone(`Exported the blueprint "${name.trim()}" with ${pluralize(chosen.length, 'automation')}.`);
                            }
                        })
                    }
                >
                    Save to a file…
                </Button>
            </CardFooter>
        </Card>
    );
}
