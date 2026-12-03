import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ExternalLink, GitPullRequest } from 'lucide-react';
import { hostLabel, targetKey, type BranchStatus, type NewPullRequest, type PullRequestInto, type RepoRef, type RepoTarget } from '@shared/github';
import { createPullRequest, setPullRequestInto } from '../github/pull-request-mutations';
import { optionalErrorText } from '../util';
import { confirmDialog } from './ConfirmDialog';
import { openLink } from '../links';
import { MentionTextarea } from './MentionTextarea';
import { MentionContext, mentionSourceOfRepo } from './mention-context';
import { Button, Checkbox, Combobox, Input, RefreshButton, Select } from './ui';
import { ciKeys } from '../github/ci-queries';
import { keyRoots } from '../query-client';
import { DraftButton } from './DraftButton';
import { useTextDraft } from '../app/text-drafts';
import { useTaskLinks } from '../app/task-links';
import { fillPullRequestTemplate } from '@shared/pr-template';
import { LocalWorkNotice } from './LocalWorkNotice';
import type { GitChanges } from '@shared/git';

const ICON = { size: 14, strokeWidth: 1.6 };

const repoName = (repo: RepoRef) => `${repo.owner}/${repo.name}`;

/** Returns the GitHub page that creates the pull request. For a fork into its parent, the head is "owner:branch". */
export function githubCompareUrl(status: BranchStatus): string {
    const branch = encodeURIComponent(status.branch);
    const head = status.fork?.into === 'parent' ? `${encodeURIComponent(status.fork.origin.owner)}:${branch}` : branch;
    return `https://github.com/${status.repo.owner}/${status.repo.name}/compare/${head}?expand=1`;
}

/**
 * The form that creates a pull request for the branch of a worktree, on GitHub or Azure DevOps.
 * After the create, the status of the worktree loads again and shows the new pull request.
 * The Refresh button loads the status again. It finds a pull request that an agent or the host created.
 */
export function CreatePullRequest({
    target,
    status,
    loading,
    onRefresh,
    localChanges,
    onShowChanges
}: {
    target: RepoTarget;
    status: BranchStatus;
    /** True while the status loads. The Refresh icon turns. */
    loading: boolean;
    /** Loads the status of the branch again. */
    onRefresh(): Promise<void>;
    /** The local git changes of the worktree. With them, the form warns about work that the remote does not have. */
    localChanges?: GitChanges;
    /** Shows the Changes tab of the worktree. */
    onShowChanges?(): void;
}) {
    // The title and the description stay when the form closes, so a ✨ draft that ends later shows here.
    const formKey = `pr-create:${targetKey(target)}:${status.branch}`;
    const bodyKey = `${formKey}:body`;
    const [title, setTitle] = useTextDraft(`${formKey}:title`, status.branch);
    // The description starts with the pull request template of the repository, with the task link of the worktree in
    // its place for the task. The template does not change in a session, so it loads one time.
    const template = useQuery({
        queryKey: [...keyRoots.pullRequestTemplate, target],
        queryFn: () => window.shipwarden.git.pullRequestTemplate(target as string),
        enabled: typeof target === 'string',
        staleTime: Number.POSITIVE_INFINITY
    });
    const task = useTaskLinks()[typeof target === 'string' ? target : ''];
    const startBody = useMemo(() => (template.data ? fillPullRequestTemplate(template.data.text, task ? { task } : {}) : ''), [template.data, task]);
    const [body, setBody] = useTextDraft(bodyKey, startBody);
    const [draft, setDraft] = useState(false);
    const [draftError, setDraftError] = useState<string>();
    // The base branch that the user chose, for the repository that gets the pull request. Undefined means the default
    // branch. A change of that repository (the "Into" field of a fork) clears the choice.
    const targetRepo = repoName(status.repo);
    const [baseChoice, setBaseChoice] = useState<{ repo: string; base: string }>();
    const base = baseChoice?.repo === targetRepo ? baseChoice.base : undefined;
    // The list of branches loads only when the user opens the combobox. This keeps the API calls low.
    const [branchesWanted, setBranchesWanted] = useState(false);
    const branches = useQuery({
        queryKey: [...ciKeys.branches(target), targetRepo],
        queryFn: () => window.shipwarden.github.branches(target),
        enabled: branchesWanted && typeof target === 'string'
    });
    // In the same repository, the head branch cannot be the base. The default branch is first in the list.
    const sameRepo = status.fork?.into !== 'parent';
    const baseGroups = useMemo(() => {
        const names = (branches.data ?? []).filter(name => !sameRepo || name !== status.branch);
        const items = names.map((name, index) => ({ value: name, label: index === 0 ? `${name} (default)` : name }));
        if (base && !names.includes(base)) items.unshift({ value: base, label: base });
        return [{ label: '', items }];
    }, [branches.data, base, sameRepo, status.branch]);
    const mutation = useMutation({
        mutationFn: ({ root, ...request }: { root: string } & NewPullRequest) => createPullRequest(root, request),
        onSuccess: () => {
            setTitle(status.branch);
            setBody(startBody);
            setBaseChoice(undefined);
        }
    });
    const into = useMutation({ mutationFn: ({ root, value }: { root: string; value: PullRequestInto }) => setPullRequestInto(root, value) });
    const busy = mutation.isPending || into.isPending;
    const error = optionalErrorText(mutation.error) ?? optionalErrorText(into.error);
    const host = hostLabel(status.host);
    const webUrl = status.createUrl ?? githubCompareUrl(status);
    const { fork } = status;
    // A pull request needs the branch on the remote. Undefined means that the host does not check, so the button stays on.
    const unpushed = status.pushed === false;

    const create = async () => {
        if (typeof target !== 'string' || !title.trim()) return;
        const intoBase = base ? ` into ${base}` : '';
        if (
            !(await confirmDialog({
                title: fork
                    ? `Create a ${draft ? 'draft ' : ''}pull request in ${repoName(status.repo)} for ${status.branch}${intoBase}?`
                    : `Create a ${draft ? 'draft ' : ''}pull request on ${host} for ${status.branch}${intoBase}?`,
                confirmLabel: 'Create pull request'
            }))
        ) {
            return;
        }
        mutation.mutate({ root: target, title: title.trim(), body, base, draft });
    };

    return (
        <div className="panel-message pr-create">
            <div className="pr-create-head">
                <p>
                    {unpushed ? (
                        <>
                            The branch <code>{status.branch}</code> is not on {fork ? repoName(fork.origin) : 'the remote'}. Push the branch, then refresh to
                            create a pull request.
                        </>
                    ) : (
                        <>
                            No pull request for <code>{status.branch}</code>. Push the branch{fork ? ` to ${repoName(fork.origin)}` : ''} before you create one.
                        </>
                    )}
                </p>
                <RefreshButton size="sm" label="Check for a pull request" refreshing={loading} onRefresh={onRefresh} />
            </div>
            <LocalWorkNotice changes={localChanges} onShowChanges={onShowChanges} />
            {typeof target === 'string' && (
                <div className="pr-create-form">
                    {fork && (
                        <div className="field">
                            <span className="field-label">Into</span>
                            <Select
                                aria-label="The repository that gets the pull request"
                                value={fork.into}
                                options={[
                                    { value: 'parent', label: `${repoName(fork.parent)} (parent)` },
                                    { value: 'origin', label: `${repoName(fork.origin)} (fork)` }
                                ]}
                                onChange={value => value !== fork.into && into.mutate({ root: target, value })}
                                disabled={busy}
                            />
                            <span className="field-hint">
                                {fork.into === 'parent'
                                    ? `The branch stays in ${repoName(fork.origin)}. The pull request goes to ${repoName(fork.parent)}.`
                                    : `The pull request stays in ${repoName(fork.origin)}.`}{' '}
                                All worktrees of this repository use this choice.
                            </span>
                        </div>
                    )}
                    <div className="field">
                        <span className="field-label">Base branch</span>
                        <Combobox
                            value={base}
                            groups={baseGroups}
                            placeholder={base ?? 'Default branch'}
                            searchPlaceholder={branches.isLoading ? 'Loading branches…' : 'Search branches'}
                            disabled={busy}
                            title="The branch that the pull request merges into"
                            aria-label="Base branch"
                            onOpen={() => setBranchesWanted(true)}
                            onChange={value => setBaseChoice({ repo: targetRepo, base: value })}
                        />
                    </div>
                    <Input value={title} placeholder="Title" onChange={event => setTitle(event.target.value)} disabled={busy} />
                    <MentionContext value={mentionSourceOfRepo(target, { ...status.repo, host: status.host })}>
                        <MentionTextarea className="input textarea" rows={5} value={body} placeholder="Description" onValueChange={setBody} disabled={busy} />
                    </MentionContext>
                    <div className="pr-create-row">
                        <Checkbox label="Draft" checked={draft} onChange={setDraft} disabled={busy} />
                        <span className="header-spacer" />
                        <DraftButton
                            worktree={target}
                            kind="pullRequest"
                            draftKey={bodyKey}
                            fallback={startBody}
                            current={body === startBody ? '' : body}
                            disabled={busy}
                            onError={setDraftError}
                        />
                    </div>
                    {(error ?? draftError) && <div className="form-error">{error ?? draftError}</div>}
                    <div className="row-buttons">
                        <Button variant="primary" icon={<GitPullRequest {...ICON} />} disabled={busy || unpushed || !title.trim()} onClick={create}>
                            Create pull request
                        </Button>
                        <Button iconEnd={<ExternalLink {...ICON} />} onClick={event => openLink(webUrl, event)}>
                            Create on {host}
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}
