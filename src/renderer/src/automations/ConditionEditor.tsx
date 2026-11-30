import { Fragment, useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import {
    CONDITION_OPS,
    MAX_NESTING,
    describeCondition,
    isConditionRule,
    type Condition,
    type ConditionOp,
    type ConditionRule
} from '@shared/automation-templates';
import type { VariableInfo } from '@shared/automations';
import { Button, Combobox, IconButton, Input, Select, type ComboboxGroup } from '../components/ui';
import { keyRoots } from '../query-client';

type Group = { all: Condition[] } | { any: Condition[] };

interface Props {
    /** The condition. Undefined: no condition. */
    value: Condition | undefined;
    /** The variables that the list of names suggests. */
    variables: VariableInfo[];
    onChange(value: Condition | undefined): void;
    /** The text when the condition is empty. */
    emptyText?: string;
    /** The paths of the repositories of the automation. The value of "repo" and "pr.repo" is a choice from them. */
    repos?: string[];
}

const NEW_RULE: ConditionRule = { var: 'branch', op: 'equals', value: '' };

/** Returns the condition as a group. The editor shows a group at the top. */
function asGroup(value: Condition | undefined): Group {
    if (!value) return { all: [] };
    if ('all' in value || 'any' in value) return value;
    return { all: [value] };
}

/** The headings of the variable groups, by the part of the name before the first dot. */
const GROUP_LABELS: Record<string, string> = {
    pr: 'Pull request',
    task: 'Task',
    comment: 'Comment',
    agent: 'Agent',
    overlap: 'Overlap',
    usage: 'Usage',
    http: 'HTTP answer'
};

/** The variables in groups for the picker. The variables without a dot come first, without a heading. */
function variableGroups(variables: VariableInfo[]): ComboboxGroup[] {
    const all = variables.some(variable => variable.name === 'http.status')
        ? variables
        : [...variables, { name: 'http.status', description: 'The status of the last HTTP answer' }];
    const groups = new Map<string, ComboboxGroup>([['', { label: '', items: [] }]]);
    for (const variable of all) {
        // "http.json.NAME" is a pattern, not a name. The user types the full name.
        if (variable.name.endsWith('.NAME')) continue;
        const prefix = variable.name.includes('.') ? variable.name.slice(0, variable.name.indexOf('.')) : '';
        const label = prefix ? (GROUP_LABELS[prefix] ?? prefix) : '';
        const group = groups.get(label) ?? { label, items: [] };
        group.items.push({ value: variable.name, label: variable.name, detail: variable.description });
        groups.set(label, group);
    }
    return [...groups.values()].filter(group => group.items.length > 0);
}

/** Returns the variable name of a typed text, or undefined when the text is not a valid name. */
function customVariable(text: string): string | undefined {
    const name = text.replace(/[{}\s]/g, '');
    return /^[\w.-]+$/.test(name) ? name : undefined;
}

/**
 * The editor of a condition: a group of rules ("all" or "any") with nested groups. A rule compares a variable with a
 * value. The names of the variables come from a list in groups, and the user can also type a name, for example
 * "http.json.id".
 */
export function ConditionEditor({ value, variables, onChange, emptyText, repos = [] }: Props) {
    const groups = useMemo(() => variableGroups(variables), [variables]);
    const group = asGroup(value);
    const items = 'all' in group ? group.all : group.any;
    return (
        <div className="automation-conditions">
            {items.length === 0 && emptyText && <div className="automation-variables">{emptyText}</div>}
            <GroupEditor group={group} context={{ groups, repos }} depth={0} onChange={next => onChange(itemsOf(next).length > 0 ? next : undefined)} />
        </div>
    );
}

/** The data that each rule editor needs. */
interface EditorContext {
    groups: ComboboxGroup[];
    repos: string[];
}

function itemsOf(group: Group): Condition[] {
    return 'all' in group ? group.all : group.any;
}

function withItems(group: Group, items: Condition[]): Group {
    return 'all' in group ? { all: items } : { any: items };
}

interface GroupProps {
    group: Group;
    context: EditorContext;
    depth: number;
    onChange(group: Group): void;
    onRemove?(): void;
}

function GroupEditor({ group, context, depth, onChange, onRemove }: GroupProps) {
    const items = itemsOf(group);
    const setItem = (index: number, item: Condition) =>
        onChange(
            withItems(
                group,
                items.map((other, i) => (i === index ? item : other))
            )
        );
    const removeItem = (index: number) =>
        onChange(
            withItems(
                group,
                items.filter((_, i) => i !== index)
            )
        );
    const renderItem = (item: Condition, index: number) => {
        if (isConditionRule(item)) {
            return <RuleEditor rule={item} context={context} onChange={next => setItem(index, next)} onRemove={() => removeItem(index)} />;
        }
        if ('not' in item) {
            // The editor has the negative operators. A "not" from a file shows as text.
            return (
                <div className="automation-condition-rule">
                    <span className="automation-variables">{describeCondition(item)} (change it in the file)</span>
                    <IconButton
                        size="sm"
                        tone="danger"
                        label="Remove the condition"
                        icon={<Trash2 size={14} strokeWidth={1.7} />}
                        onClick={() => removeItem(index)}
                    />
                </div>
            );
        }
        return <GroupEditor group={item} context={context} depth={depth + 1} onChange={next => setItem(index, next)} onRemove={() => removeItem(index)} />;
    };
    return (
        <div className={depth > 0 ? 'automation-condition-group nested' : 'automation-condition-group'}>
            {(items.length > 1 || depth > 0) && (
                <div className="automation-condition-head">
                    <Select<'all' | 'any'>
                        aria-label="How the conditions combine"
                        value={'all' in group ? 'all' : 'any'}
                        options={[
                            { value: 'all', label: 'All of these agree' },
                            { value: 'any', label: 'One or more of these agree' }
                        ]}
                        onChange={mode => onChange(mode === 'all' ? { all: items } : { any: items })}
                    />
                    {onRemove && (
                        <IconButton size="sm" tone="danger" label="Remove the group" icon={<Trash2 size={14} strokeWidth={1.7} />} onClick={onRemove} />
                    )}
                </div>
            )}
            {items.map((item, index) => (
                // The word between two items tells how they combine, and shows where one condition stops.
                // biome-ignore lint/suspicious/noArrayIndexKey: A condition has no ID. The position is its identity in the group.
                <Fragment key={index}>
                    {index > 0 && <div className="automation-condition-join">{'all' in group ? 'and' : 'or'}</div>}
                    {renderItem(item, index)}
                </Fragment>
            ))}
            <div className="automation-condition-add">
                <Button icon={<Plus size={13} strokeWidth={1.8} />} onClick={() => onChange(withItems(group, [...items, { ...NEW_RULE }]))}>
                    Add a condition
                </Button>
                {depth < MAX_NESTING - 1 && (
                    <Button icon={<Plus size={13} strokeWidth={1.8} />} onClick={() => onChange(withItems(group, [...items, { any: [{ ...NEW_RULE }] }]))}>
                        Add a group
                    </Button>
                )}
            </div>
        </div>
    );
}

interface RuleProps {
    rule: ConditionRule;
    context: EditorContext;
    onChange(rule: ConditionRule): void;
    onRemove(): void;
}

function RuleEditor({ rule, context, onChange, onRemove }: RuleProps) {
    const op = CONDITION_OPS.find(item => item.op === rule.op);
    // A name from a file or a typed name is not in the list. It shows in its own group, so the picker can show it.
    const known = context.groups.some(group => group.items.some(item => item.value === rule.var));
    const groups = known || !rule.var ? context.groups : [...context.groups, { label: 'Other', items: [{ value: rule.var, label: rule.var }] }];
    const repoVariable = (rule.var === 'repo' || rule.var === 'pr.repo') && (rule.op === 'equals' || rule.op === 'notEquals') && context.repos.length > 0;
    return (
        <div className="automation-condition-rule automation-condition-line">
            <Combobox
                className="automation-condition-var"
                aria-label="Variable"
                placeholder="Choose a variable"
                searchPlaceholder="Search or type a name"
                value={rule.var}
                groups={groups}
                customValue={customVariable}
                onChange={name => onChange({ ...rule, var: name })}
            />
            <Select<ConditionOp>
                aria-label="Operator"
                value={rule.op}
                options={CONDITION_OPS.map(item => ({ value: item.op, label: item.label }))}
                onChange={next => {
                    const needsValue = CONDITION_OPS.find(item => item.op === next)?.needsValue;
                    onChange(needsValue ? { var: rule.var, op: next, value: rule.value ?? '' } : { var: rule.var, op: next });
                }}
            />
            {op?.needsValue && repoVariable && (
                <RepoValuePicker
                    variable={rule.var as 'repo' | 'pr.repo'}
                    repos={context.repos}
                    value={rule.value ?? ''}
                    onChange={value => onChange({ ...rule, value })}
                />
            )}
            {op?.needsValue && !repoVariable && (
                <Input
                    mono
                    className="automation-condition-value"
                    aria-label="Value"
                    placeholder={rule.op === 'matches' || rule.op === 'notMatches' ? 'eng-*' : 'Value or {{variable}}'}
                    value={rule.value ?? ''}
                    spellCheck={false}
                    onChange={event => onChange({ ...rule, value: event.target.value })}
                />
            )}
            <IconButton size="sm" tone="danger" label="Remove the condition" icon={<Trash2 size={14} strokeWidth={1.7} />} onClick={onRemove} />
        </div>
    );
}

interface RepoValueProps {
    variable: 'repo' | 'pr.repo';
    /** The paths of the local repositories. */
    repos: string[];
    value: string;
    onChange(value: string): void;
}

/**
 * The value picker of "repo" and "pr.repo". "repo" is the folder name of a repository. "pr.repo" is the name on the
 * host, for example acme/api. The user can also type a different value.
 */
function RepoValuePicker({ variable, repos, value, onChange }: RepoValueProps) {
    const api = window.shipwarden;
    // The host name of a local repository does not change. The cache keeps it, so each repository needs one request.
    const remotes = useQueries({
        queries: repos.map(repo => ({
            queryKey: [...keyRoots.repoOf, repo],
            queryFn: () => api.github.repoOf(repo),
            staleTime: Number.POSITIVE_INFINITY,
            enabled: variable === 'pr.repo'
        }))
    });
    const items = repos.flatMap((repo, index) => {
        const folder = repo.split('/').filter(Boolean).pop() ?? repo;
        if (variable === 'repo') return [{ value: folder, label: folder, detail: repo }];
        const remote = remotes[index]?.data;
        return remote ? [{ value: `${remote.owner}/${remote.name}`, label: `${remote.owner}/${remote.name}`, detail: folder }] : [];
    });
    const unique = items.filter((item, index) => items.findIndex(other => other.value === item.value) === index);
    const groups: ComboboxGroup[] = [{ label: '', items: unique }];
    if (value && !unique.some(item => item.value === value)) groups.push({ label: 'Other', items: [{ value, label: value }] });
    const loading = variable === 'pr.repo' && remotes.some(query => query.isPending);
    return (
        <Combobox
            className="automation-condition-value"
            aria-label="Value"
            placeholder={loading ? 'Loading the repositories…' : 'Choose a repository'}
            searchPlaceholder="Search or type a value"
            value={value}
            groups={groups}
            customValue={text => text}
            onChange={onChange}
        />
    );
}
