import { useId, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ChevronLeft, ChevronRight, CircleAlert, Play, Plus, Trash2, X, Zap } from 'lucide-react';
import {
    ACTION_TYPES,
    MANUAL_ENTITIES,
    SECRET_NAME_PATTERN,
    TRIGGER_TYPES,
    TOKEN_LIMIT_MAX,
    TOKEN_LIMIT_MIN,
    TOKEN_LIMIT_STEP,
    USAGE_LIMIT_MAX,
    USAGE_LIMIT_MIN,
    clampUsageLimit,
    USAGE_LIMIT_STEP,
    actionAllowed,
    actsOnTasks,
    actsOnWorktrees,
    bindingProblems,
    defaultAction,
    defaultTrigger,
    flattenActions,
    manualTarget,
    MAX_IDLE_FOR_MINUTES,
    needsRepo,
    normalizeAutomation,
    triggerVariables,
    usedSecrets,
    type Automation,
    type AutomationAction,
    type AutomationRun,
    type AutomationStatus,
    type LabelRepo,
    type ManualEntity,
    type RunStatus,
    type Trigger,
    type TriggerType,
    type StationChoice,
    type StationId
} from '@shared/automations';
import type { AgentDefinition } from '@shared/settings';
import { STATIONS, stationByTrigger } from '@shared/blueprints';
import { includesFactoryRepos, scopedAutomations, type Factory } from '@shared/factories';
import type { TaskCollection } from '@shared/tasks';
import { Age, Button, ButtonGroup, Checkbox, Combobox, cx, IconButton, Input, Select, sortedGroups } from '../components/ui';
import { collectionsQueryOptions, connectionsQueryOptions } from '../components/tasks/use-task-source';
import { SettingsRow } from '../components/settings-ui';
import { automationSummary, labelWarning } from './automation-summary';
import { radioGroupKeys } from '../components/keyboard';
import { errorText } from '../util';
import { LimitField } from './LimitField';
import { ActionList } from './AutomationActions';
import { ConditionEditor } from './ConditionEditor';
import { useAutomationList, useAutomationRuns } from './automation-queries';
import { automationEngine } from './engine';
import { pickManualRun } from './manual-run';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const STATUS_OPTIONS: { id: AutomationStatus; label: string; title: string }[] = [
    { id: 'on', label: 'On', title: 'The automation runs.' },
    { id: 'dry-run', label: 'Dry run', title: 'The automation records what it would do, and does nothing.' },
    { id: 'off', label: 'Off', title: 'The automation does not run.' }
];

/** The side panel shows this number of runs. */
const LAST_RUNS = 3;

interface Props {
    initial: Automation;
    /** The ID of the saved file, for a change of a saved automation. */
    previousId?: string;
    /** True for an automation from an import. It saves with the status "off". */
    imported?: boolean;
    /** The automation of "Describe it…": the agent that wrote it, and the problems of its binding. */
    drafted?: { agent: string; problems: string[] };
    /** The repositories of all projects. */
    repos: string[];
    repoLabel(repo: string): string;
    agents: AgentDefinition[];
    onSave(automation: Automation, previousId?: string): Promise<void>;
    onCancel(): void;
}

/** Splits a list of names at commas. */
function splitNames(text: string): string[] | undefined {
    const list = text
        .split(',')
        .map(item => item.trim())
        .filter(Boolean);
    return list.length > 0 ? list : undefined;
}

/** The place of the button of a manual automation, for the preview. */
const BUTTON_PLACES: Record<ManualEntity, string> = {
    worktree: 'Shows in the worktree header as',
    pullRequest: 'Shows in the PR panel as',
    task: 'Shows in the task details as',
    none: ''
};

/** The words before the trigger select. A manual trigger reads "When you click a Button on a Pull request". */
function triggerLead(trigger: Trigger): string {
    return trigger.type === 'manual' ? 'When you click a' : 'When';
}

/** The form that makes or changes an automation. It has its own top bar with the status, "Cancel", and "Save". */
export function AutomationEditor({ initial, previousId, imported, drafted, repos, repoLabel, agents, onSave, onCancel }: Props) {
    const [draft, setDraft] = useState<Automation>(initial);
    const [error, setError] = useState<string>();
    const [notice, setNotice] = useState<string>();
    const [saving, setSaving] = useState(false);
    const id = useId();
    const { state } = useAutomationRuns();
    const { factories } = useAutomationList().list;
    const change = (patch: Partial<Automation>) => setDraft(current => ({ ...current, ...patch }));
    /** Changes the branch pattern or the condition. An empty field goes away. */
    const setConditions = (patch: Partial<NonNullable<Automation['conditions']>>) =>
        setDraft(current => {
            const next = { ...current.conditions, ...patch };
            const clean = Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined));
            return { ...current, conditions: Object.keys(clean).length > 0 ? clean : undefined };
        });
    const trigger = draft.trigger;
    const problems = bindingProblems(draft, repos);
    const connections = useQuery(connectionsQueryOptions());
    const connectionName = connections.data?.list.find(item => item.id === draft.binding.connectionId)?.name;

    /** Sets a new trigger. Keeps the actions that can follow it. A trigger without a valid action gets one. */
    const applyTrigger = (next: Trigger) => {
        const actions = keepAllowed(draft.actions, next);
        const fallback = ACTION_TYPES.find(item => actionAllowed(item.type, next))?.type ?? 'notify';
        change({ trigger: next, actions: actions.length > 0 ? actions : [defaultAction(fallback)] });
    };
    const setTriggerType = (type: TriggerType) => applyTrigger(defaultTrigger(type));
    const setTrigger = (patch: Partial<Trigger>) => change({ trigger: { ...trigger, ...patch } as Trigger });
    const manual = trigger.type === 'manual';
    const secretNames = Object.keys(draft.binding.secrets ?? {});
    const showSecrets = secretNames.length > 0 || flattenActions(draft.actions).some(action => action.type === 'http');
    const hasStartAgent = flattenActions(draft.actions).some(action => action.type === 'startAgent');

    const save = async () => {
        setError(undefined);
        try {
            const value = normalizeAutomation({ ...draft, status: imported ? 'off' : draft.status });
            if (value.status !== 'off' && problems.length > 0) {
                throw new Error(`${problems.join(' ')} Or set the status to "Off".`);
            }
            setSaving(true);
            await onSave(value, previousId);
        } catch (err) {
            setError(errorText(err));
        } finally {
            setSaving(false);
        }
    };

    /** Starts a dry run of the saved automation on a target that the user selects. */
    const test = async (anchor: Element) => {
        setError(undefined);
        setNotice(undefined);
        try {
            const saved = previousId;
            if (!saved) return;
            // The picker offers only the repositories that the automation acts on, also through its factories.
            const [scoped] = scopedAutomations([{ ...draft, id: saved }], factories);
            const picked = await pickManualRun(
                scoped,
                repos.filter(repo => !scoped.binding.skipRepos?.includes(repo)),
                repoLabel,
                anchor
            );
            if (!picked) return;
            await automationEngine.runNow(saved, picked.event, picked.place, { dryRun: true });
            setNotice(`Recorded a dry run for ${picked.event.label}. "Last runs" shows the result.`);
        } catch (err) {
            setError(errorText(err));
        }
    };

    const singleRepo = !actsOnWorktrees(trigger);
    const repoChoices = [...new Set([...repos, ...(draft.binding.repos ?? [])])];
    const choiceLabel = (repo: string) => (repos.includes(repo) ? repoLabel(repo) : `${repo} (not in a project)`);
    const hasConditions = !!draft.conditions?.when;
    const warning = labelWarning(draft);
    const runs = previousId ? state.runs.filter(run => run.automationId === previousId).slice(0, LAST_RUNS) : [];
    const target = manualTarget(trigger);
    const testLabel =
        target === 'task'
            ? 'Test on a task (dry run)'
            : target === 'worktree'
              ? manual && trigger.entity === 'pullRequest'
                  ? 'Test on a PR (dry run)'
                  : 'Test on a worktree (dry run)'
              : 'Test (dry run)';
    const whereHint = actsOnTasks(trigger)
        ? 'Which repository gets the task'
        : singleRepo
          ? 'The repository of the new worktrees and agents'
          : manual
            ? 'Which worktrees show the button'
            : 'Which worktrees count';
    const selectedRepos = draft.binding.repos ?? [];
    const myFactories = factories.filter(factory => draft.binding.factories?.includes(factory.id));
    /** A pull request or agent automation in a factory acts on the repositories of its factories. */
    const factoryScoped = actsOnWorktrees(trigger) && myFactories.length > 0;
    const factoryRepos = [...new Set(myFactories.flatMap(factory => factory.repos))];
    const setFactories = (next: string[]) => {
        const { factories: _old, ...rest } = draft.binding;
        change({ binding: { ...rest, ...(next.length > 0 ? { factories: next } : {}) } });
    };
    const setRepos = (next: string[]) => change({ binding: { ...draft.binding, repos: next.length > 0 ? next : undefined } });

    const onlyIf = hasConditions ? undefined : (
        <div className="flow-field">
            <span className="automation-field-label">Only if</span>
            <div className="automation-only-if">
                <span>{manual ? 'Always show' : 'Always run'}</span>
                <Button
                    variant="ghost"
                    size="sm"
                    className="automation-link-button"
                    icon={<Plus size={13} />}
                    onClick={() => setConditions({ when: { all: [{ var: 'branch', op: 'equals', value: '' }] } })}
                >
                    Condition
                </Button>
            </div>
        </div>
    );

    return (
        <div className="automation-editor-view">
            <header className="automation-editor-bar">
                <Button variant="ghost" className="view-back" icon={<ChevronLeft size={16} />} onClick={onCancel}>
                    Automations
                </Button>
                <div className="automation-editor-bar-actions">
                    {!imported && (
                        <ButtonGroup className="automation-status-switch" role="radiogroup" label="Status" onKeyDown={radioGroupKeys}>
                            {STATUS_OPTIONS.map(option => (
                                <Button
                                    key={option.id}
                                    role="radio"
                                    aria-checked={draft.status === option.id}
                                    title={option.title}
                                    className={`status-${option.id}`}
                                    icon={option.id === 'on' ? <span className="automation-status-dot" /> : undefined}
                                    onClick={() => change({ status: option.id })}
                                >
                                    {option.label}
                                </Button>
                            ))}
                        </ButtonGroup>
                    )}
                    <span className="automation-editor-bar-divider" aria-hidden="true" />
                    <Button variant="ghost" onClick={onCancel}>
                        Cancel
                    </Button>
                    <Button variant="primary" disabled={saving} onClick={() => void save()}>
                        {saving ? 'Saving…' : imported ? 'Import' : 'Save'}
                    </Button>
                </div>
            </header>

            <div className="automations-scroll">
                <div className="automation-editor">
                    <div className="automation-editor-names">
                        <input
                            className="automation-name-input"
                            value={draft.name}
                            maxLength={80}
                            aria-label="Name"
                            placeholder="Name of the automation"
                            onChange={event => change({ name: event.target.value })}
                        />
                        <input
                            className="automation-description-input"
                            value={draft.description ?? ''}
                            maxLength={1000}
                            aria-label="Description"
                            placeholder="Add a short description"
                            onChange={event => change({ description: event.target.value || undefined })}
                        />
                    </div>
                    {imported && (
                        <p className="automation-note">
                            An imported automation starts "Off". Read the trigger, the prompts, and the actions. Then save it and turn it on in the list.
                        </p>
                    )}
                    {drafted && (
                        <p className="automation-note">
                            {drafted.agent} wrote this automation from your description. Read the trigger, the prompts, and the actions, then save it.{' '}
                            {initial.status === 'dry-run'
                                ? 'It starts in "Dry run": it records what it would do, and does nothing.'
                                : `It starts "Off": ${drafted.problems.join(' ')}`}
                        </p>
                    )}
                    {error && <div className="form-error">{error}</div>}
                    {notice && <div className="automation-notice">{notice}</div>}

                    <div className="automation-editor-layout">
                        <div className="automation-editor-main">
                            <EditorSection number={1} title="Trigger" hint="What starts it">
                                <div className="automation-trigger-line">
                                    <span className="automation-joiner">{triggerLead(trigger)}</span>
                                    <Select
                                        className="automation-type-select"
                                        aria-label="Trigger"
                                        value={trigger.type}
                                        options={TRIGGER_TYPES.map(item => ({ value: item.type, label: item.type === 'manual' ? 'Button' : item.label }))}
                                        onChange={setTriggerType}
                                    />
                                    {trigger.type === 'task.new' && <TaskSourceFields draft={draft} change={change} />}
                                    {trigger.type === 'manual' && (
                                        <>
                                            <span className="automation-joiner">on a</span>
                                            <Select<ManualEntity>
                                                className="automation-auto-select"
                                                aria-label="Button on"
                                                value={trigger.entity}
                                                options={MANUAL_ENTITIES.map(item => ({ value: item.entity, label: item.label }))}
                                                onChange={entity => applyTrigger({ ...trigger, entity })}
                                            />
                                        </>
                                    )}
                                </div>
                                {trigger.type === 'task.new' && (
                                    <div className="automation-field-grid">
                                        <div className="flow-field">
                                            <label className="automation-field-label" htmlFor={`${id}-field-1`}>
                                                Label is any of
                                            </label>
                                            <Input
                                                id={`${id}-field-1`}
                                                placeholder="Any label"
                                                defaultValue={trigger.labels?.join(', ') ?? ''}
                                                onBlur={event => setTrigger({ labels: splitNames(event.target.value) })}
                                            />
                                        </div>
                                        <div className="flow-field">
                                            <label className="automation-field-label" htmlFor={`${id}-field-2`}>
                                                Status is
                                            </label>
                                            <Input
                                                id={`${id}-field-2`}
                                                placeholder="Any status"
                                                value={trigger.status ?? ''}
                                                onChange={event => setTrigger({ status: event.target.value || undefined })}
                                            />
                                        </div>
                                        <div className="flow-field">
                                            <span className="automation-field-label">Assignee</span>
                                            <Checkbox
                                                className="automation-check-field"
                                                label="Assigned to me"
                                                checked={!!trigger.assignedToMe}
                                                onChange={checked => setTrigger({ assignedToMe: checked || undefined })}
                                            />
                                        </div>
                                    </div>
                                )}
                                {trigger.type === 'pr.comment' && (
                                    <div className="automation-field-grid">
                                        <div className="flow-field">
                                            <label className="automation-field-label" htmlFor={`${id}-field-3`}>
                                                Ignore these authors
                                            </label>
                                            <Input
                                                id={`${id}-field-3`}
                                                placeholder="GitHub logins, separated by commas"
                                                defaultValue={trigger.ignoreAuthors?.join(', ') ?? ''}
                                                onBlur={event => setTrigger({ ignoreAuthors: splitNames(event.target.value) })}
                                            />
                                        </div>
                                        <div className="flow-field">
                                            <span className="automation-field-label">Kind</span>
                                            <Checkbox
                                                className="automation-check-field"
                                                title={'Only reviews, for example "Changes requested". Not single comments.'}
                                                label="Only reviews"
                                                checked={!!trigger.reviewsOnly}
                                                onChange={checked => setTrigger({ reviewsOnly: checked || undefined })}
                                            />
                                        </div>
                                    </div>
                                )}
                                {trigger.type === 'agent.done' && (
                                    <Checkbox
                                        label="Only when the branch has no open pull request"
                                        checked={!!trigger.withoutPullRequest}
                                        onChange={checked => setTrigger({ withoutPullRequest: checked || undefined })}
                                    />
                                )}
                                {trigger.type === 'agent.needsInput' && (
                                    <div className="automation-inline">
                                        <span className="automation-field">
                                            <label htmlFor={`${id}-idle-for`}>Run after the agent waits</label>
                                            <Input
                                                id={`${id}-idle-for`}
                                                type="number"
                                                min={0}
                                                max={MAX_IDLE_FOR_MINUTES}
                                                className="automation-number"
                                                value={trigger.idleFor ?? 0}
                                                onChange={event => {
                                                    const minutes = Math.round(Number(event.target.value));
                                                    setTrigger({ idleFor: minutes > 0 ? Math.min(minutes, MAX_IDLE_FOR_MINUTES) : undefined });
                                                }}
                                            />{' '}
                                            minutes
                                        </span>
                                    </div>
                                )}
                                {trigger.type === 'usage.threshold' && (
                                    <div className="automation-inline">
                                        <span className="automation-field">
                                            <label htmlFor={`${id}-usage-percent`}>Run at plan usage</label>
                                            <Input
                                                id={`${id}-usage-percent`}
                                                type="number"
                                                min={USAGE_LIMIT_MIN}
                                                max={USAGE_LIMIT_MAX}
                                                step={USAGE_LIMIT_STEP}
                                                className="automation-number"
                                                value={trigger.percent}
                                                onChange={event => setTrigger({ percent: Math.round(Number(event.target.value)) })}
                                                onBlur={() => setTrigger({ percent: clampUsageLimit(trigger.percent) })}
                                            />{' '}
                                            %
                                        </span>
                                    </div>
                                )}
                                {trigger.type === 'schedule' && (
                                    <div className="automation-schedule">
                                        {DAY_NAMES.map((day, index) => (
                                            <label key={day} className={`automation-day${trigger.days.includes(index) ? ' on' : ''}`}>
                                                <input
                                                    type="checkbox"
                                                    checked={trigger.days.includes(index)}
                                                    onChange={event =>
                                                        setTrigger({
                                                            days: event.target.checked
                                                                ? [...trigger.days, index].sort()
                                                                : trigger.days.filter(item => item !== index)
                                                        })
                                                    }
                                                />
                                                {day}
                                            </label>
                                        ))}
                                        <span className="automation-joiner">at</span>
                                        <Input
                                            type="time"
                                            aria-label="Time"
                                            value={trigger.time}
                                            onChange={event => setTrigger({ time: event.target.value })}
                                        />
                                    </div>
                                )}
                                {trigger.type === 'manual' && trigger.entity !== 'none' && (
                                    <div className="automation-field-grid two">
                                        <div className="flow-field">
                                            <label className="automation-field-label" htmlFor={`${id}-field-4`}>
                                                Button label
                                            </label>
                                            <Input
                                                id={`${id}-field-4`}
                                                value={trigger.button ?? ''}
                                                maxLength={40}
                                                placeholder={draft.name}
                                                onChange={event => setTrigger({ button: event.target.value || undefined })}
                                            />
                                        </div>
                                        <div className="flow-field">
                                            <span className="automation-field-label">{BUTTON_PLACES[trigger.entity]}</span>
                                            <div className="automation-button-preview">
                                                <span className="automation-button-sample">
                                                    <Zap size={12} aria-hidden="true" />
                                                    {trigger.button || draft.name || 'Button'}
                                                </span>
                                                <span>Runs when you click it</span>
                                            </div>
                                        </div>
                                    </div>
                                )}
                                {!(trigger.type === 'manual' && trigger.entity !== 'none') && <p className="automation-hint">{triggerNote(trigger)}</p>}
                            </EditorSection>

                            <EditorSection number={2} title="Where" hint={whereHint}>
                                {actsOnTasks(trigger) ? (
                                    <LabelRepoFields
                                        rules={draft.binding.labelRepos ?? []}
                                        repos={repoChoices}
                                        repoLabel={choiceLabel}
                                        fallback={draft.binding.repos?.[0] ?? ''}
                                        onFallback={repo => change({ binding: { ...draft.binding, repos: repo ? [repo] : undefined } })}
                                        onChange={rules => change({ binding: { ...draft.binding, labelRepos: rules.length > 0 ? rules : undefined } })}
                                    />
                                ) : singleRepo ? (
                                    <div className="automation-trigger-line">
                                        <Select
                                            className="automation-wide-select"
                                            aria-label="Repository"
                                            value={draft.binding.repos?.[0] ?? ''}
                                            options={[
                                                { value: '', label: 'Select a repository' },
                                                ...repoChoices.map(repo => ({ value: repo, label: choiceLabel(repo) }))
                                            ]}
                                            onChange={repo => change({ binding: { ...draft.binding, repos: repo ? [repo] : undefined } })}
                                        />
                                        {!needsRepo(draft) && <span className="automation-joiner">Optional for these actions.</span>}
                                    </div>
                                ) : factoryScoped ? (
                                    <div className="flow-field">
                                        <span className="automation-field-label">Repositories</span>
                                        <p className="automation-hint">
                                            {factoryRepos.length > 0
                                                ? `The repositories of its factories: ${factoryRepos.map(choiceLabel).join(', ')}.`
                                                : 'Its factories have no repositories. The automation acts on no repository until you add one to a factory.'}
                                        </p>
                                    </div>
                                ) : (
                                    <div className="flow-field">
                                        <span className="automation-field-label">
                                            Repositories
                                            <span className="automation-field-count">
                                                {' · '}
                                                {selectedRepos.length > 0 ? `${selectedRepos.length} of ${repoChoices.length}` : 'all'}
                                            </span>
                                        </span>
                                        <RepoTags repos={repoChoices} selected={selectedRepos} repoLabel={choiceLabel} onChange={setRepos} />
                                    </div>
                                )}
                                {(factories.length > 0 || myFactories.length > 0) && (
                                    <div className="flow-field">
                                        <span className="automation-field-label">Factories</span>
                                        <FactoryTags factories={factories} selected={draft.binding.factories ?? []} onChange={setFactories} />
                                        {factories.length > 0 && actsOnWorktrees(trigger) && myFactories.length === 0 && (
                                            <Checkbox
                                                label={
                                                    trigger.type === 'manual'
                                                        ? 'Also show on repositories in a factory'
                                                        : 'Also run on repositories in a factory'
                                                }
                                                title="A factory has its own automations for its repositories. Select this to use this automation there too."
                                                checked={includesFactoryRepos(draft)}
                                                onChange={checked => change({ binding: { ...draft.binding, includeFactoryRepos: checked } })}
                                            />
                                        )}
                                    </div>
                                )}
                                {(factories.length > 0 || draft.station) && (
                                    <div className="flow-field">
                                        <span className="automation-field-label">Station on the map</span>
                                        <Select
                                            aria-label="Station on the map"
                                            className="automation-wide-select"
                                            value={draft.station ?? ''}
                                            options={[
                                                { value: '', label: `Select from the trigger: ${stationLabel(stationByTrigger(draft))}` },
                                                ...STATIONS.map(station => ({ value: station.id, label: station.label })),
                                                { value: 'none', label: 'No station' }
                                            ]}
                                            onChange={value => change({ station: (value || undefined) as StationChoice | undefined })}
                                        />
                                        <p className="automation-hint">
                                            The station changes only the factory map. It does not change when the automation runs.
                                        </p>
                                    </div>
                                )}
                                {actsOnWorktrees(trigger) ? (
                                    <div className="automation-field-grid two">
                                        <div className="flow-field">
                                            <label className="automation-field-label" htmlFor={`${id}-field-5`}>
                                                Branches
                                            </label>
                                            <Input
                                                id={`${id}-field-5`}
                                                mono
                                                placeholder="All branches, or a pattern such as eng-*"
                                                value={draft.conditions?.branchPattern ?? ''}
                                                onChange={event => setConditions({ branchPattern: event.target.value || undefined })}
                                            />
                                        </div>
                                        {onlyIf}
                                    </div>
                                ) : (
                                    onlyIf
                                )}
                                {hasConditions && (
                                    <div className="flow-field">
                                        <span className="automation-field-label">
                                            Only if{' '}
                                            <span className="automation-field-count">
                                                {manual ? '· the button shows only when these agree' : '· the automation runs only when these agree'}
                                            </span>
                                        </span>
                                        <ConditionEditor
                                            value={draft.conditions?.when}
                                            variables={triggerVariables(trigger)}
                                            repos={draft.binding.repos?.length ? draft.binding.repos : repos}
                                            onChange={when => setConditions({ when })}
                                        />
                                    </div>
                                )}
                            </EditorSection>

                            <EditorSection number={3} title="Actions" hint="In order. A failed action stops the run.">
                                <ActionList
                                    actions={draft.actions}
                                    trigger={trigger}
                                    agents={agents}
                                    secrets={secretNames}
                                    repos={draft.binding.repos?.length ? draft.binding.repos : repos}
                                    required
                                    onChange={actions => change({ actions })}
                                />
                            </EditorSection>

                            {showSecrets && (
                                <EditorSection
                                    number={4}
                                    title="Secrets"
                                    hint="Values for the HTTP requests. They stay on this Mac. An export does not contain them."
                                >
                                    <SecretFields
                                        secrets={draft.binding.secrets ?? {}}
                                        used={usedSecrets(draft)}
                                        onChange={secrets =>
                                            change({ binding: { ...draft.binding, secrets: Object.keys(secrets).length > 0 ? secrets : undefined } })
                                        }
                                    />
                                </EditorSection>
                            )}
                        </div>

                        <aside className="automation-editor-side">
                            <section className="automation-side-card">
                                <h2 className="automation-side-title">In plain words</h2>
                                <p className="automation-summary">{automationSummary(draft, connectionName)}</p>
                                {draft.status === 'dry-run' && !imported && (
                                    <p className="flow-field-note">Dry run: the automation records what it would do, and does nothing.</p>
                                )}
                                {[...problems, ...(warning ? [warning] : [])].map(problem => (
                                    <div key={problem} className="automation-side-warning">
                                        <CircleAlert size={14} />
                                        <span>{problem}</span>
                                    </div>
                                ))}
                                {previousId && (
                                    <Button
                                        className="automation-test-button"
                                        icon={<Play size={12} fill="currentColor" />}
                                        title="The test uses the saved version of the automation. It records what the automation would do, and does nothing."
                                        onClick={event => void test(event.currentTarget)}
                                    >
                                        {testLabel}
                                    </Button>
                                )}
                            </section>

                            {previousId && (
                                <section className="automation-side-card">
                                    <h2 className="automation-side-title">Last runs</h2>
                                    {runs.length === 0 ? (
                                        <p className="flow-field-note">No runs yet.</p>
                                    ) : (
                                        <ul className="automation-side-runs">
                                            {runs.map(run => (
                                                <SideRun key={run.id} run={run} />
                                            ))}
                                        </ul>
                                    )}
                                    <Button variant="link" className="automation-see-runs" onClick={onCancel}>
                                        See all runs
                                    </Button>
                                </section>
                            )}

                            {(!manual || hasStartAgent) && (
                                <section className="automation-side-card">
                                    <h2 className="automation-side-title">Limits</h2>
                                    {manual && (
                                        <p className="flow-field-note">A click is the approval, so a manual automation has no approval and no run limits.</p>
                                    )}
                                    {!manual && (
                                        <>
                                            <div className="automation-limit-row">
                                                <div className="flow-field-label">Approval</div>
                                                <ButtonGroup role="radiogroup" label="Approval" onKeyDown={radioGroupKeys}>
                                                    {(['auto', 'ask'] as const).map(value => (
                                                        <Button
                                                            key={value}
                                                            role="radio"
                                                            aria-checked={draft.limits.approval === value}
                                                            onClick={() => change({ limits: { ...draft.limits, approval: value } })}
                                                        >
                                                            {value === 'auto' ? 'Run at once' : 'Ask first'}
                                                        </Button>
                                                    ))}
                                                </ButtonGroup>
                                                <div className="flow-field-note">
                                                    "Ask first": each run waits for you in the Automations view, and a notification tells you.
                                                </div>
                                            </div>
                                            <LimitRow
                                                label="Tokens each day"
                                                note="Claude Code only. No runs start after the limit until midnight."
                                                control={
                                                    <LimitField
                                                        value={draft.limits.dailyTokens ?? null}
                                                        fallback={1_000_000}
                                                        min={TOKEN_LIMIT_MIN}
                                                        max={TOKEN_LIMIT_MAX}
                                                        step={TOKEN_LIMIT_STEP}
                                                        unit="tokens"
                                                        label="Tokens each day for this automation"
                                                        onSave={dailyTokens => change({ limits: { ...draft.limits, dailyTokens: dailyTokens ?? undefined } })}
                                                    />
                                                }
                                            />
                                            <LimitRow
                                                label="Pause at plan usage"
                                                note="Claude or Codex, in percent. The limit for all automations also applies."
                                                control={
                                                    <LimitField
                                                        value={draft.limits.pauseAtUsage ?? null}
                                                        fallback={70}
                                                        min={USAGE_LIMIT_MIN}
                                                        max={USAGE_LIMIT_MAX}
                                                        step={USAGE_LIMIT_STEP}
                                                        unit="%"
                                                        label="Pause this automation at plan usage, in percent"
                                                        onSave={pauseAtUsage =>
                                                            change({ limits: { ...draft.limits, pauseAtUsage: pauseAtUsage ?? undefined } })
                                                        }
                                                    />
                                                }
                                            />
                                            <LimitRow
                                                label="Runs for each target"
                                                note="For one pull request, worktree, or task. This stops a loop such as fix, fail, fix."
                                                control={
                                                    <Input
                                                        type="number"
                                                        min={1}
                                                        max={100}
                                                        aria-label="Runs for each target"
                                                        className="automation-number"
                                                        value={draft.limits.maxRunsPerTarget}
                                                        onChange={event =>
                                                            change({ limits: { ...draft.limits, maxRunsPerTarget: Number(event.target.value) } })
                                                        }
                                                    />
                                                }
                                            />
                                        </>
                                    )}
                                    {hasStartAgent && (
                                        <LimitRow
                                            label="Agents at the same time"
                                            note="More runs wait."
                                            control={
                                                <Input
                                                    type="number"
                                                    min={1}
                                                    max={100}
                                                    aria-label="Agents at the same time"
                                                    className="automation-number"
                                                    value={draft.limits.maxRunning}
                                                    onChange={event => change({ limits: { ...draft.limits, maxRunning: Number(event.target.value) } })}
                                                />
                                            }
                                        />
                                    )}
                                </section>
                            )}
                        </aside>
                    </div>
                </div>
            </div>
        </div>
    );
}

/** The note under the controls of a trigger. */
function triggerNote(trigger: Trigger): string {
    switch (trigger.type) {
        case 'task.new':
            return 'ShipWarden reads the tasks every 5 minutes. Tasks that match when you turn this on do not run, and done tasks never count. Empty filters match all tasks.';
        case 'schedule':
            return 'Local time. A time that passes while ShipWarden is closed does not run later.';
        case 'agent.needsInput':
            return 'Use 0 to run at once. When the agent stops waiting before this time, the automation does not run. Use {{agent.waitFor}} in a condition to select permissions or questions.';
        case 'usage.threshold':
            return 'Claude or Codex, in percent. Each limit (for example 5h or Weekly) runs one time until it resets. Use {{usage.summary}} in a notification or a message.';
        case 'manual':
            return MANUAL_ENTITIES.find(item => item.entity === trigger.entity)?.description ?? '';
        default:
            return TRIGGER_TYPES.find(item => item.type === trigger.type)?.description ?? '';
    }
}

/** A numbered section of the editor: a card with a head (number, title, and hint) and a body. */
function EditorSection({ number, title, hint, children }: { number: number; title: string; hint: string; children: ReactNode }) {
    return (
        <section className="automation-section-card">
            <header className="automation-section-head">
                <span className="automation-section-number">{number}</span>
                <h2>{title}</h2>
                <span className="automation-section-hint">{hint}</span>
            </header>
            <div className="automation-section-body">{children}</div>
        </section>
    );
}

function LimitRow({ label, note, control }: { label: string; note: string; control: ReactNode }) {
    return (
        <div className="automation-limit-row">
            <div className="automation-limit-text">
                <div className="flow-field-label">{label}</div>
                <div className="flow-field-note">{note}</div>
            </div>
            {control}
        </div>
    );
}

/** The color of the dot of each run status in "Last runs". */
const RUN_DOT_TONES: Record<RunStatus, string> = {
    pending: 'warning',
    held: 'warning',
    running: 'pending',
    done: 'ok',
    failed: 'danger',
    skipped: 'warning',
    'dry-run': 'info'
};

/** A pull request number ("#4052") or a task ID ("ENG-12205") at the start of a run target. */
const TARGET_REF = /^(#\d+|[A-Z][A-Z0-9]*-\d+)\b/;

/** A run in "Last runs": the target, the result, and the age. */
function SideRun({ run }: { run: AutomationRun }) {
    const ref = TARGET_REF.exec(run.event.label)?.[1];
    const result = run.detail?.split('\n').find(line => line.trim()) ?? '';
    return (
        <li className="automation-side-run">
            <span className={cx('automation-side-run-dot', `tone-${RUN_DOT_TONES[run.status]}`)} aria-hidden="true" />
            <span className="automation-side-run-text">
                <span className="automation-side-run-target" title={run.event.label}>
                    {ref ? <code>{ref}</code> : run.event.label}
                    {run.status !== 'done' && (
                        <span className={cx('automation-side-run-status', `tone-${RUN_DOT_TONES[run.status]}`)}>{statusWord(run.status)}</span>
                    )}
                </span>
                {result && (
                    <span className="automation-side-run-result" title={run.detail}>
                        {result}
                    </span>
                )}
            </span>
            <Age date={new Date(run.updatedAt).toISOString()} />
        </li>
    );
}

function statusWord(status: RunStatus): string {
    const words: Record<RunStatus, string> = {
        pending: 'waiting for approval',
        held: 'waiting',
        running: 'running',
        done: 'done',
        failed: 'failed',
        skipped: 'skipped',
        'dry-run': 'dry run'
    };
    return words[status];
}

interface RepoTagsProps {
    repos: string[];
    selected: string[];
    repoLabel(repo: string): string;
    onChange(next: string[]): void;
}

/** The repositories of a worktree automation: a tag for each selected repository, and a searchable list to add more. */
export function RepoTags({ repos, selected, repoLabel, onChange }: RepoTagsProps) {
    const [openRequest, setOpenRequest] = useState(0);
    return (
        <div className="automation-tag-field">
            {selected.map(repo => (
                <span key={repo} className="automation-tag">
                    {repoLabel(repo)}
                    <button type="button" aria-label={`Remove ${repoLabel(repo)}`} onClick={() => onChange(selected.filter(item => item !== repo))}>
                        <X size={12} />
                    </button>
                </span>
            ))}
            {selected.length === 0 && <span className="automation-tag-empty">All repositories of all projects</span>}
            <Button variant="ghost" size="sm" className="automation-link-button" icon={<Plus size={13} />} onClick={() => setOpenRequest(count => count + 1)}>
                Add
            </Button>
            <Combobox
                className="automation-tag-picker"
                value={undefined}
                values={selected}
                openRequest={openRequest}
                groups={[{ label: '', items: repos.map(repo => ({ value: repo, label: repoLabel(repo) })) }]}
                placeholder=""
                searchPlaceholder="Search repositories"
                aria-label="Add a repository"
                onChange={repo => onChange(selected.includes(repo) ? selected.filter(item => item !== repo) : [...selected, repo])}
            />
        </div>
    );
}

/** The label of a station, or "No station". */
function stationLabel(station: StationId | undefined): string {
    return STATIONS.find(item => item.id === station)?.label ?? 'No station';
}

interface FactoryTagsProps {
    factories: readonly Factory[];
    selected: string[];
    onChange(next: string[]): void;
}

/** The factories of an automation: a tag for each factory, and a searchable list to add more. */
function FactoryTags({ factories, selected, onChange }: FactoryTagsProps) {
    const [openRequest, setOpenRequest] = useState(0);
    const nameOf = (id: string) => factories.find(item => item.id === id)?.name ?? `${id} (deleted)`;
    return (
        <div className="automation-tag-field">
            {selected.map(id => (
                <span key={id} className="automation-tag">
                    {nameOf(id)}
                    <button type="button" aria-label={`Remove ${nameOf(id)}`} onClick={() => onChange(selected.filter(item => item !== id))}>
                        <X size={12} />
                    </button>
                </span>
            ))}
            {selected.length === 0 && <span className="automation-tag-empty">No factory</span>}
            <Button variant="ghost" size="sm" className="automation-link-button" icon={<Plus size={13} />} onClick={() => setOpenRequest(count => count + 1)}>
                Add
            </Button>
            <Combobox
                className="automation-tag-picker"
                value={undefined}
                values={selected}
                openRequest={openRequest}
                groups={[{ label: '', items: factories.map(factory => ({ value: factory.id, label: factory.name })) }]}
                placeholder=""
                searchPlaceholder="Search factories"
                aria-label="Add a factory"
                onChange={id => onChange(selected.includes(id) ? selected.filter(item => item !== id) : [...selected, id])}
            />
        </div>
    );
}

/** The task manager and the collections of a "task.new" trigger, in the line of the trigger. */
function TaskSourceFields({ draft, change }: { draft: Automation; change(patch: Partial<Automation>): void }) {
    const connections = useQuery(connectionsQueryOptions());
    const connectionId = draft.binding.connectionId;
    const collections = useQuery({ ...collectionsQueryOptions(connectionId), enabled: !!connectionId, staleTime: 5 * 60_000 });
    const selected = draft.binding.collections ?? [];
    const list = collections.data?.list ?? [];
    // A selected collection that the task manager does not show now stays in the list, so you can remove it.
    const choices: TaskCollection[] = [
        ...list,
        ...selected.filter(item => !list.some(other => other.id === item.id)).map(item => ({ id: item.id, name: item.name ?? item.id }))
    ];
    return (
        <>
            <span className="automation-joiner">in</span>
            <Select
                className="automation-auto-select"
                aria-label="Task manager"
                value={connectionId ?? ''}
                options={[
                    { value: '', label: connections.isPending ? 'Loading…' : 'Select a task manager' },
                    ...(connections.data?.list ?? []).map(connection => ({ value: connection.id, label: connection.name }))
                ]}
                onChange={id =>
                    change({
                        binding: { ...draft.binding, connectionId: id || undefined, collections: undefined }
                    })
                }
            />
            {connectionId && (
                <>
                    <ChevronRight size={14} className="automation-joiner" aria-hidden="true" />
                    <Combobox
                        className="automation-collections"
                        value={undefined}
                        values={selected.map(item => item.id)}
                        groups={sortedGroups(
                            choices,
                            collection => collection.path ?? '',
                            collection => ({ value: collection.id, label: collection.name })
                        )}
                        placeholder={collections.isPending ? 'Loading…' : 'Select collections'}
                        searchPlaceholder="Search collections"
                        onChange={id => {
                            const next = selected.some(item => item.id === id)
                                ? selected.filter(item => item.id !== id)
                                : [...selected, { id, name: list.find(item => item.id === id)?.name }];
                            change({ binding: { ...draft.binding, collections: next.length > 0 ? next : undefined } });
                        }}
                    />
                </>
            )}
            {collections.error && <div className="form-error">{errorText(collections.error)}</div>}
        </>
    );
}

interface LabelRepoProps {
    rules: LabelRepo[];
    repos: string[];
    repoLabel(repo: string): string;
    /** The repository of a task when no rule matches. Empty: the task does not run. */
    fallback: string;
    onFallback(repo: string): void;
    onChange(rules: LabelRepo[]): void;
}

/** The rules that select the repository of a task by its label, and the repository for any other label. */
function LabelRepoFields({ rules, repos, repoLabel, fallback, onFallback, onChange }: LabelRepoProps) {
    const setRule = (index: number, patch: Partial<LabelRepo>) => onChange(rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)));
    const repoOptions = repos.map(repo => ({ value: repo, label: repoLabel(repo) }));
    return (
        <div className="automation-label-repos">
            {rules.length > 0 && (
                <div className="automation-label-repo automation-label-repo-head">
                    <span>If the label is</span>
                    <span />
                    <span>use repository</span>
                </div>
            )}
            {rules.map((rule, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: The rules have no IDs. The index is their place in the list.
                <div key={index} className="automation-label-repo">
                    <Input placeholder="Label" aria-label="Label" value={rule.label} onChange={event => setRule(index, { label: event.target.value })} />
                    <ArrowRight size={14} className="automation-joiner" aria-hidden="true" />
                    <Select
                        aria-label="Repository"
                        value={rule.repo}
                        options={[{ value: '', label: 'Select a repository' }, ...repoOptions]}
                        onChange={repo => setRule(index, { repo })}
                    />
                    <IconButton
                        size="sm"
                        tone="danger"
                        label="Remove the rule"
                        icon={<Trash2 size={14} strokeWidth={1.7} />}
                        onClick={() => onChange(rules.filter((_, i) => i !== index))}
                    />
                </div>
            ))}
            <div className={`automation-label-repo automation-label-fallback${rules.length > 0 ? ' divided' : ''}`}>
                <span className="automation-any-label">{rules.length > 0 ? 'Any other label' : 'Any task'}</span>
                <ArrowRight size={14} className="automation-joiner" aria-hidden="true" />
                <Select
                    aria-label={rules.length > 0 ? 'Repository for any other label' : 'Repository'}
                    value={fallback}
                    options={[{ value: '', label: "Don't run" }, ...repoOptions]}
                    onChange={onFallback}
                />
                <span />
            </div>
            <div>
                <Button icon={<Plus size={13} strokeWidth={1.8} />} onClick={() => onChange([...rules, { label: '', repo: '' }])}>
                    Add a rule
                </Button>
            </div>
        </div>
    );
}

/** Returns the actions that can follow the trigger, also in the lists of "If" actions. */
function keepAllowed(actions: AutomationAction[], trigger: Trigger): AutomationAction[] {
    return actions
        .filter(action => actionAllowed(action.type, trigger))
        .map(action =>
            action.type === 'if'
                ? // biome-ignore lint/suspicious/noThenProperty: "then" is a list of actions, not a function, so the object is not a promise.
                  { ...action, then: keepAllowed(action.then, trigger), ...(action.else ? { else: keepAllowed(action.else, trigger) } : {}) }
                : action
        );
}

interface SecretProps {
    secrets: Record<string, string>;
    /** The names that the HTTP requests use. */
    used: string[];
    onChange(secrets: Record<string, string>): void;
}

/**
 * The secrets of the HTTP requests. They stay on this Mac, in the automation file. An export does not contain them.
 * The names that the requests use and that have no value show first.
 */
function SecretFields({ secrets, used, onChange }: SecretProps) {
    const [newName, setNewName] = useState('');
    const [newValue, setNewValue] = useState('');
    const names = [...new Set([...Object.keys(secrets), ...used])];
    const taken = names.includes(newName);
    const canAdd = SECRET_NAME_PATTERN.test(newName) && !taken && newValue !== '';
    const set = (name: string, value: string) => onChange({ ...secrets, [name]: value });
    const add = () => {
        if (!canAdd) return;
        set(newName, newValue);
        setNewName('');
        setNewValue('');
    };
    const nameProblem =
        newName === ''
            ? undefined
            : taken
              ? `The automation has a secret ${newName} already. Change its value above.`
              : SECRET_NAME_PATTERN.test(newName)
                ? undefined
                : 'The name must start with a letter or _, then have letters, digits and _ only.';
    const remove = (name: string) => onChange(Object.fromEntries(Object.entries(secrets).filter(([key]) => key !== name)));
    return (
        <div className="automation-secrets">
            <p className="automation-hint">Use {'{{secret.NAME}}'} in the address, a header, or the body. The run history shows •••.</p>
            {names.map(name => (
                <SettingsRow key={name} label={name} description={used.includes(name) ? undefined : 'No HTTP request uses this secret.'}>
                    <div className="automation-label-repo">
                        <Input
                            type="password"
                            mono
                            aria-label={`The value of ${name}`}
                            placeholder="Value"
                            autoComplete="off"
                            value={secrets[name] ?? ''}
                            onChange={event => set(name, event.target.value)}
                        />
                        <IconButton
                            size="sm"
                            tone="danger"
                            label="Remove the secret"
                            icon={<Trash2 size={14} strokeWidth={1.7} />}
                            onClick={() => remove(name)}
                        />
                    </div>
                </SettingsRow>
            ))}
            <SettingsRow label="Add a secret" description="Type the name and the value. Then use {{secret.NAME}} in an HTTP request.">
                <div className="automation-secret-add">
                    <div className="automation-label-repo">
                        <Input
                            mono
                            aria-label="The name of the new secret"
                            placeholder="TOKEN"
                            autoComplete="off"
                            spellCheck={false}
                            value={newName}
                            onChange={event => setNewName(event.target.value.trim())}
                            onKeyDown={event => event.key === 'Enter' && add()}
                        />
                        <Input
                            type="password"
                            mono
                            aria-label="The value of the new secret"
                            placeholder="Value"
                            autoComplete="off"
                            value={newValue}
                            onChange={event => setNewValue(event.target.value)}
                            onKeyDown={event => event.key === 'Enter' && add()}
                        />
                        <Button icon={<Plus size={13} strokeWidth={1.8} />} disabled={!canAdd} onClick={add}>
                            Add
                        </Button>
                    </div>
                    {nameProblem && <div className="automation-warning">{nameProblem}</div>}
                </div>
            </SettingsRow>
        </div>
    );
}
