import { useEffect, useMemo, useRef } from 'react';
import { useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { pullRequestWebUrl, type BranchStatus, type BranchSummary, type MergedPullRequest } from '@shared/github';
import type { Plan } from '@shared/plans';
import {
    EMPTY_LINKS,
    linkKey,
    mergedPullRequestOf,
    missingLinks,
    planLinks,
    statsLinks,
    worktreeLink,
    type TaskPullRequest,
    type TaskPullRequestState
} from '@shared/task-pull-requests';
import { linkMatchesTask, taskLinkOf, type Task, type TaskLink } from '@shared/tasks';
import type { Worktree } from '@shared/worktrees';
import { branchStatusKey } from '../github/use-branch-status';
import { keyRoots } from '../query-client';
import { withoutKey } from './tabs';

/** The query key of the task links of all worktrees. */
export const taskLinksKey = [...keyRoots.tasks, 'links'];

/** The task links with the link of one worktree. Null removes the link. */
export function withTaskLink(links: Record<string, TaskLink>, worktreePath: string, link: TaskLink | null): Record<string, TaskLink> {
    return link ? { ...links, [worktreePath]: link } : withoutKey(links, worktreePath);
}

/** Writes the start of work on a task to the agent stats log. The Stats view measures the time to merge from it. */
export function recordTaskStart(worktree: string, task: Task, agent: string) {
    void window.shipwarden.stats.started({ worktree, agent, task: task.key ? `${task.key} ${task.title}` : task.title }).catch(() => undefined);
}

/** The link of a task, for one worktree. */
export { taskLinkOf } from '@shared/tasks';

/**
 * The worktrees other than `worktreePath` that have a link to the task of `link`. A task has one worktree, so a new
 * link removes these links.
 */
export function otherWorktreesOfTask(links: Record<string, TaskLink>, link: TaskLink, worktreePath: string): string[] {
    const connectionId = link.connectionId ?? link.pluginId;
    const task = { id: link.taskId, url: link.url };
    return Object.entries(links)
        .filter(([path, other]) => path !== worktreePath && linkMatchesTask(other, connectionId, task))
        .map(([path]) => path);
}

const NO_LINKS: Record<string, TaskLink> = {};

/**
 * The task of each worktree, by worktree path. Only this page changes the links, and `saveTaskLink` puts each change
 * in the cache. Thus the links load one time and do not become stale.
 */
export function useTaskLinks(): Record<string, TaskLink> {
    return (
        useQuery({
            queryKey: taskLinksKey,
            queryFn: () => window.shipwarden.tasks.links(),
            staleTime: Number.POSITIVE_INFINITY,
            refetchInterval: false
        }).data ?? NO_LINKS
    );
}

/**
 * Saves or removes (with null) the task link of a worktree, then puts the change in the cache. When the links did not
 * load yet, the load can give the old links, so the links load again. A new task or no task also removes the pull
 * request links that the worktree made for the old task, except with `keepPullRequests`. The main process sends that
 * change.
 */
export async function saveTaskLink(
    client: QueryClient,
    worktreePath: string,
    link: TaskLink | null,
    options: { keepPullRequests?: boolean } = {}
): Promise<void> {
    await window.shipwarden.tasks.setLink(worktreePath, link, options);
    if (client.getQueryData(taskLinksKey)) {
        client.setQueryData<Record<string, TaskLink>>(taskLinksKey, links => links && withTaskLink(links, worktreePath, link));
    } else {
        await client.invalidateQueries({ queryKey: taskLinksKey });
    }
}

/**
 * Links a worktree to a task. The link replaces the old task link of the worktree. The task loses its links to other
 * worktrees, so the task has one worktree.
 */
export async function linkWorktreeToTask(client: QueryClient, links: Record<string, TaskLink>, worktreePath: string, link: TaskLink): Promise<void> {
    for (const other of otherWorktreesOfTask(links, link, worktreePath)) {
        // The work of the other worktree on this task stays real, so its pull request links stay.
        await saveTaskLink(client, other, null, { keepPullRequests: true });
    }
    await saveTaskLink(client, worktreePath, link);
}

/** The query key of the links between tasks and pull requests. */
export const pullRequestLinksKey = [...keyRoots.tasks, 'pullRequestLinks'];

/**
 * The links between tasks and pull requests (see `src/shared/task-pull-requests.ts`). The main process keeps them and
 * sends each change, also from the CLI and the MCP tools. The page puts the change in the cache, so the links load one
 * time and do not become stale.
 */
export function usePullRequestLinks(): { state: TaskPullRequestState; loaded: boolean } {
    const client = useQueryClient();
    useEffect(() => window.shipwarden.tasks.onPullRequestLinksChanged(state => client.setQueryData(pullRequestLinksKey, state)), [client]);
    const query = useQuery({
        queryKey: pullRequestLinksKey,
        queryFn: () => window.shipwarden.tasks.pullRequestLinks(),
        staleTime: Number.POSITIVE_INFINITY,
        refetchInterval: false
    });
    return { state: query.data ?? EMPTY_LINKS, loaded: query.isSuccess };
}

/** Adds links between tasks and pull requests, then puts all links in the cache. */
export async function linkPullRequests(client: QueryClient, added: TaskPullRequest[]): Promise<void> {
    if (added.length === 0) return;
    client.setQueryData(pullRequestLinksKey, await window.shipwarden.tasks.linkPullRequests(added));
}

/** Removes a link between a task and a pull request, then puts all links in the cache. */
export async function unlinkPullRequest(client: QueryClient, key: string): Promise<void> {
    client.setQueryData(pullRequestLinksKey, await window.shipwarden.tasks.unlinkPullRequest(key));
}

/**
 * Links the pull requests of the worktrees and the plan steps to their tasks automatically. The pull request of a
 * worktree comes from the branch summaries that the sidebar loads, or from the cached state of the worktree. Thus a
 * pull request that a terminal command opened gets a link too. This hook sends no request to the code host.
 */
export function useAutoPullRequestLinks(
    taskLinks: Record<string, TaskLink>,
    worktreesByRepo: Record<string, Worktree[]>,
    summaries: Record<string, Record<string, BranchSummary>>,
    plans: readonly Plan[]
): void {
    const client = useQueryClient();
    const { state, loaded } = usePullRequestLinks();
    const linked = useMemo(
        () =>
            Object.entries(worktreesByRepo).flatMap(([repo, list]) =>
                list.flatMap(worktree => (taskLinks[worktree.path] ? [{ repo, worktree, task: taskLinks[worktree.path] }] : []))
            ),
        [worktreesByRepo, taskLinks]
    );
    // The cached pull request of each linked worktree. These observers never load: the worktree view loads the state.
    const statusPullRequests = useQueries({
        queries: linked.map(item => ({
            queryKey: branchStatusKey(item.worktree.path),
            queryFn: () => window.shipwarden.github.status(item.worktree.path),
            enabled: false
        })),
        combine: combinePullRequests
    });
    const sending = useRef(new Set<string>());

    useEffect(() => {
        if (!loaded) return;
        const now = Date.now();
        const candidates: TaskPullRequest[] = [...planLinks(plans, now)];
        linked.forEach((item, index) => {
            const branch = item.worktree.branch;
            const own = statusPullRequests[index];
            const summary = branch ? summaries[item.repo]?.[branch] : undefined;
            const pr = own ?? summary;
            if (!pr) return;
            const made = worktreeLink(
                { task: item.task, worktree: item.worktree.path, repo: item.repo, branch, url: pr.url, number: pr.number, title: pr.title },
                now
            );
            if (made) candidates.push(made);
        });
        const missing = missingLinks(state, candidates).filter(link => !sending.current.has(linkKey(link.task, link.pullRequest)));
        if (missing.length === 0) return;
        const keys = missing.map(link => linkKey(link.task, link.pullRequest));
        for (const key of keys) sending.current.add(key);
        void linkPullRequests(client, missing)
            .catch(() => undefined)
            .finally(() => {
                for (const key of keys) sending.current.delete(key);
            });
    }, [loaded, state, plans, linked, summaries, client, statusPullRequests]);
}

/** The pull request of each cached worktree state. A stable function lets React Query keep the same array. */
function combinePullRequests(results: readonly { data?: BranchStatus | null }[]) {
    return results.map(result => result.data?.pullRequest);
}

/**
 * Links the pull requests of a task from the agent stats log, for work that started before the links existed (see
 * `statsLinks`). It runs one time for each task in a session, when the task opens. The log is a local file.
 */
export function useStatsBackfill(task: Pick<Task, 'id' | 'key' | 'title' | 'url'> | undefined, connectionId: string, pluginId: string): void {
    const client = useQueryClient();
    const { state, loaded } = usePullRequestLinks();
    const done = useRef(new Set<string>());
    useEffect(() => {
        if (!task || !loaded) return;
        const id = `${connectionId}:${task.id}`;
        if (done.current.has(id)) return;
        done.current.add(id);
        void client
            .fetchQuery({ queryKey: keyRoots.stats, queryFn: () => window.shipwarden.stats.events(), staleTime: 60_000 })
            .then(events => linkPullRequests(client, missingLinks(state, statsLinks(events, task, taskLinkOf(task, connectionId, pluginId)))))
            .catch(() => undefined);
    }, [task, loaded, state, connectionId, pluginId, client]);
}

/** The time that the merged pull requests of a repository stay fresh for a removal. */
const MERGED_FRESH_MS = 60_000;

/**
 * Links the merged pull request of a worktree that ShipWarden removes to the task of the worktree. Usually the link
 * exists already, from `useAutoPullRequestLinks`. This covers a pull request that merged before the page saw it. The
 * cached pull request of the worktree, or the cached merged pull requests of the repository, give the answer. Else one
 * request loads the merged pull requests of the repository.
 */
export async function linkMergedPullRequest(client: QueryClient, repoPath: string, worktree: Worktree, link: TaskLink): Promise<void> {
    const status = client.getQueryData<BranchStatus | null>(branchStatusKey(worktree.path));
    const mergedKey = [...keyRoots.mergedBranches, repoPath];
    const cached = worktree.branch ? client.getQueryData<Record<string, MergedPullRequest>>(mergedKey)?.[worktree.branch] : undefined;
    let pullRequest = mergedPullRequestOf(worktree, status?.pullRequest, cached);
    if (!pullRequest && worktree.branch) {
        const merged = await client.fetchQuery({
            queryKey: mergedKey,
            queryFn: () => window.shipwarden.github.mergedBranches(repoPath),
            staleTime: MERGED_FRESH_MS
        });
        pullRequest = mergedPullRequestOf(worktree, null, merged[worktree.branch]);
    }
    if (!pullRequest) return;
    const remote =
        status?.repo ??
        (await client.fetchQuery({ queryKey: [...keyRoots.repoOf, repoPath], queryFn: () => window.shipwarden.github.repoOf(repoPath) }).catch(() => null));
    const url = pullRequest.url ?? (remote ? pullRequestWebUrl(remote, pullRequest.number) : undefined);
    if (!url) return;
    const made = worktreeLink(
        { task: link, worktree: worktree.path, repo: repoPath, branch: worktree.branch, url, number: pullRequest.number, title: pullRequest.title },
        Date.now()
    );
    if (made) await linkPullRequests(client, [made]);
}
