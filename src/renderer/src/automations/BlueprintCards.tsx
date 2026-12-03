import { useId, useState } from 'react';
import { Copy, Download, LayoutTemplate, X } from 'lucide-react';
import { describeTrigger, type Automation } from '@shared/automations';
import { BUILT_IN_BLUEPRINTS, exportBlueprint, planBlueprint, type Blueprint } from '@shared/blueprints';
import { pluralize } from '@shared/format';
import { Button, Card, CardBody, CardFooter, CardHeader, Checkbox, Field, IconButton, Input, TextArea } from '../components/ui';
import { SettingsRow } from '../components/settings-ui';
import { errorText } from '../util';
import { RepoTags } from './AutomationEditor';
import { saveAutomation } from './automation-queries';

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
    /** The repositories of all projects. */
    repos: string[];
    repoLabel(repo: string): string;
    /** Goes back to the gallery. Undefined for an imported blueprint. */
    onBack?(): void;
    onClose(): void;
    /** Gets the saved automations and the names of the automations that the apply skipped. */
    onApplied(result: { created: Automation[]; skipped: string[]; needsSetup: string[] }): void;
}

/**
 * The second step of a blueprint: the user selects the automations, the repositories, and the approval. The new
 * automations start as dry runs. `shipwarden blueprint apply` and the MCP tool blueprint_apply do the same.
 */
export function BlueprintApply({ blueprint, imported, automations, repos, repoLabel, onBack, onClose, onApplied }: ApplyProps) {
    const [selected, setSelected] = useState<string[]>(() => blueprint.automations.map(item => item.id));
    const [chosenRepos, setChosenRepos] = useState<string[]>([]);
    const [careful, setCareful] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string>();
    const items = planBlueprint(blueprint, automations, repos, { repos: chosenRepos, careful });
    const toCreate = items.filter(item => item.automation && selected.includes(item.definition.id));

    const create = async () => {
        setSaving(true);
        setError(undefined);
        const created: Automation[] = [];
        try {
            for (const item of toCreate) if (item.automation) created.push(await saveAutomation(item.automation));
            onApplied({
                created,
                skipped: items.filter(item => item.skipped).map(item => item.definition.name),
                needsSetup: toCreate.filter(item => item.problems.length > 0).map(item => item.definition.name)
            });
        } catch (err) {
            setError(created.length > 0 ? `Created ${pluralize(created.length, 'automation')}, then: ${errorText(err)}` : errorText(err));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Card as="section" className="blueprint-card">
            <CardHeader
                icon={<LayoutTemplate size={14} />}
                title={imported ? `Import "${blueprint.name}"` : blueprint.name}
                description={blueprint.description ?? 'A set of automations from a different user. Read each automation before you turn it on.'}
                actions={<IconButton label="Close" icon={<X size={14} />} onClick={onClose} />}
            />
            <CardBody>
                <ul className="blueprint-items">
                    {items.map(item => {
                        const on = selected.includes(item.definition.id);
                        const note = item.skipped ?? (item.problems.length > 0 ? `Starts off. ${item.problems.join(' ')}` : undefined);
                        return (
                            <li key={item.definition.id}>
                                <Checkbox
                                    checked={on && !item.skipped}
                                    disabled={!!item.skipped || saving}
                                    label={item.definition.name}
                                    description={
                                        <>
                                            {describeTrigger(item.definition.trigger)}
                                            {note && <span className={item.skipped ? undefined : 'blueprint-item-note'}> · {note}</span>}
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
                    label="Repositories"
                    description="The pull request and agent automations act only on these repositories. A task or schedule automation uses the first one."
                >
                    <RepoTags repos={repos} selected={chosenRepos} repoLabel={repoLabel} onChange={setChosenRepos} />
                </SettingsRow>
                <SettingsRow
                    label="Ask before each run"
                    description="Each run of each automation waits for your approval."
                    control={<Checkbox checked={careful} disabled={saving} aria-label="Ask before each run" onChange={setCareful} />}
                />
                {error && <div className="form-error">{error}</div>}
            </CardBody>
            <CardFooter>
                <span className="blueprint-footer-note">The automations start as dry runs. They record what they would do, and do nothing.</span>
                {onBack && (
                    <Button variant="ghost" disabled={saving} onClick={onBack}>
                        Back
                    </Button>
                )}
                <Button variant="primary" disabled={saving || toCreate.length === 0} onClick={() => void create()}>
                    {toCreate.length === 0 ? 'Nothing to create' : `Create ${pluralize(toCreate.length, 'automation')}`}
                </Button>
            </CardFooter>
        </Card>
    );
}

interface ExportProps {
    automations: readonly Automation[];
    onClose(): void;
    onDone(message: string): void;
}

/**
 * Exports automations as one blueprint, so a different user can import them. The text has no paths, no secrets, and
 * no status. `shipwarden blueprint export` and the MCP tool blueprint_export give the same text.
 */
export function BlueprintExport({ automations, onClose, onDone }: ExportProps) {
    const nameId = useId();
    const descriptionId = useId();
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [selected, setSelected] = useState<string[]>(() => automations.filter(item => item.status !== 'off').map(item => item.id));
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
                title="Export a blueprint"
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
