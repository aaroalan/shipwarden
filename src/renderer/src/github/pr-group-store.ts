import { useMemo, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ReviewPromptInput } from '@shared/agent-review';
import {
    groupReviewComments,
    groupReviewPrompt,
    parseGroupReview,
    prKey,
    reviewCommentsPrompt,
    selectReviewComments,
    reviewComment,
    withCommentsSent,
    withCommentText,
    withoutComment,
    type GroupReviewComment,
    type GroupReviewCounts,
    type PrGroup
} from '@shared/pr-groups';
import type { ReviewStrictness } from '@shared/review-strictness';
import { keyRoots, queryClient } from '../query-client';
import { errorText } from '../util';
import { promptGroupAgents, type BatchSendResult } from './pr-group-agents';
import { pullRequestQuery, reviewStore } from './review-store';
import { defaultReviewStrictness } from './review-strictness';

const api = window.shipwarden.prGroups;

/** The query of all groups. Only this module changes the groups, and each save patches the cache. */
export const groupsQuery = {
    queryKey: [...keyRoots.prGroups, 'list'] as const,
    queryFn: () => api.list(),
    staleTime: Number.POSITIVE_INFINITY,
    refetchInterval: false as const
};

const NO_GROUPS: PrGroup[] = [];

/** All groups, the newest change first, and whether they loaded. */
export function useGroups(): { groups: PrGroup[]; loaded: boolean } {
    const query = useQuery(groupsQuery);
    return { groups: query.data ?? NO_GROUPS, loaded: query.isSuccess };
}

/** The group with the ID, or undefined. */
export function useGroup(id: string | undefined): PrGroup | undefined {
    const { groups } = useGroups();
    return useMemo(() => groups.find(group => group.id === id), [groups, id]);
}

/** Returns all groups. The first call loads them from the file. Then they come from the cache. */
export function loadGroups(): Promise<PrGroup[]> {
    return queryClient.ensureQueryData(groupsQuery);
}

/** Returns the cached group with the ID. */
export function cachedGroup(id: string): PrGroup | undefined {
    return queryClient.getQueryData<PrGroup[]>(groupsQuery.queryKey)?.find(group => group.id === id);
}

function putInCache(group: PrGroup): void {
    queryClient.setQueryData<PrGroup[]>(groupsQuery.queryKey, list => [group, ...(list ?? []).filter(item => item.id !== group.id)]);
}

/** The saves of each group, in order. A change starts from the result of the change before it. */
const saving = new Map<string, Promise<unknown>>();

/**
 * Changes a group and saves it. The cache shows the change at once. The changes of one group run one after the
 * other, and each change reads the newest copy. Returns the saved group, or undefined when the group does not exist.
 * When `change` throws an error, nothing changes and the promise rejects.
 */
export function updateGroup(id: string, change: (group: PrGroup) => PrGroup): Promise<PrGroup | undefined> {
    const previous = saving.get(id) ?? Promise.resolve();
    const next = previous
        .catch(() => undefined)
        .then(async () => {
            const current = cachedGroup(id);
            if (!current) return undefined;
            const changed = { ...change(current), updatedAt: Date.now() };
            putInCache(changed);
            return api.save(changed);
        });
    saving.set(id, next);
    void next.finally(() => {
        if (saving.get(id) === next) saving.delete(id);
    });
    return next;
}

/** Saves a new group and puts it first in the cache. */
export async function createGroup(group: PrGroup): Promise<PrGroup> {
    putInCache(group);
    return api.save(group);
}

/** Removes a group from the file and from the cache. A review that runs stops. */
export async function removeGroup(id: string): Promise<void> {
    cancelGroupReview(id);
    await api.remove(id);
    queryClient.setQueryData<PrGroup[]>(groupsQuery.queryKey, list => list?.filter(group => group.id !== id));
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Group reviews                                                                                                       */
/* ------------------------------------------------------------------------------------------------------------------ */

/** The state of the review of a group: it runs, or it failed with an error. A done review is in `lastReview`. */
export type GroupRunState = { status: 'idle' } | { status: 'running'; id: string; stage: 'load' | 'agent' } | { status: 'error'; error: string };

const IDLE: GroupRunState = { status: 'idle' };
let runs: ReadonlyMap<string, GroupRunState> = new Map();
const listeners = new Set<() => void>();

function setRun(groupId: string, state: GroupRunState): void {
    const next = new Map(runs);
    if (state.status === 'idle') next.delete(groupId);
    else next.set(groupId, state);
    runs = next;
    listeners.forEach(listener => listener());
}

function runOf(groupId: string): GroupRunState {
    return runs.get(groupId) ?? IDLE;
}

function isRun(groupId: string, id: string): boolean {
    const current = runOf(groupId);
    return current.status === 'running' && current.id === id;
}

/** The review state of a group, for a view. The view can close and open again while the agent works. */
export function useGroupRun(groupId: string | undefined): GroupRunState {
    return useSyncExternalStore(
        listener => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        () => (groupId ? runOf(groupId) : IDLE)
    );
}

/**
 * Asks the agent to review all pull requests of the group in one run. The agent posts nothing.
 * The line comments for each pull request become pending comments of the user on that pull request, and the summary
 * of each pull request goes into its review text. The summary of the group goes into `lastReview` of the group.
 * Without `strictness`, the review uses the default of the repositories.
 */
export async function runGroupReview(groupId: string, strictness?: ReviewStrictness): Promise<void> {
    const group = cachedGroup(groupId);
    if (!group || runOf(groupId).status === 'running') return;
    if (group.pullRequests.length === 0) {
        setRun(groupId, { status: 'error', error: 'The group has no pull requests. Add a pull request first.' });
        return;
    }
    const id = crypto.randomUUID();
    setRun(groupId, { status: 'running', id, stage: 'load' });
    try {
        // The newest data: the agent must review the current head commits.
        const loaded = await Promise.all(
            group.pullRequests.map(async item => {
                const [pr, files] = await Promise.all([
                    queryClient.fetchQuery({ ...pullRequestQuery(item.repo, item.number), staleTime: 0 }),
                    reviewStore.loadFiles(item.repo, item.number, true)
                ]);
                return { item, pr, files, key: prKey(item) };
            })
        );
        if (!isRun(groupId, id)) return;
        setRun(groupId, { status: 'running', id, stage: 'agent' });
        const inputs: ReviewPromptInput[] = loaded.map(({ item, pr, files }) => ({ pr, repo: item.repo, files }));
        const level = strictness ?? (await defaultReviewStrictness(group.pullRequests.map(item => item.repo)));
        if (!isRun(groupId, id)) return;
        const prompt = groupReviewPrompt({ name: group.name, note: group.note, pullRequests: inputs, strictness: level });
        const result = await api.review({
            id,
            prompt,
            pullRequests: loaded.map(({ item, pr }) => ({ repo: item.repo, number: item.number, headRefOid: pr.headRefOid }))
        });
        if (!isRun(groupId, id)) return;

        const parsed = parseGroupReview(
            result.answer,
            loaded.map(({ key, files }) => ({ key, files }))
        );
        const heads: Record<string, string> = {};
        const counts: Record<string, GroupReviewCounts> = {};
        const summaries: Record<string, string> = {};
        for (const { item, pr, key } of loaded) {
            heads[key] = pr.headRefOid;
            const review = parsed.reviews.get(key);
            counts[key] = { comments: review?.comments.length ?? 0, notes: review?.unplaced.length ?? 0 };
            if (review?.summary) summaries[key] = review.summary;
            if (review) reviewStore.applyAgentReview(item.repo, item.number, review, result.agent);
        }
        // The group file keeps the comments, so the review stays after the page closes and after a restart.
        const comments = groupReviewComments(
            loaded.map(({ key }) => key),
            parsed.reviews
        );
        await updateGroup(groupId, current => ({
            ...current,
            // The titles can change. The list shows the newest titles before the pull requests load.
            pullRequests: current.pullRequests.map(item => {
                const found = loaded.find(entry => entry.key === prKey(item));
                return found ? { ...item, title: found.pr.title } : item;
            }),
            lastReview: { at: Date.now(), agent: result.agent, summary: parsed.summary, heads, counts, summaries, comments }
        }));
        setRun(groupId, IDLE);
    } catch (error) {
        if (!isRun(groupId, id)) return;
        setRun(groupId, { status: 'error', error: errorText(error) });
    }
}

/** Stops the review of a group. */
export function cancelGroupReview(groupId: string): void {
    const current = runOf(groupId);
    if (current.status !== 'running') return;
    setRun(groupId, IDLE);
    void api.cancelReview(current.id);
}

/** Hides the error of the last review of a group. */
export function dismissGroupError(groupId: string): void {
    if (runOf(groupId).status === 'error') setRun(groupId, IDLE);
}

/**
 * Removes the last review of a group: its summary and its saved comments. The agent review comments that wait in the
 * review of each pull request of the group also go, as for "Clear agent review" of one pull request. The comments of
 * the user stay. A review that runs continues.
 */
export async function clearGroupReview(groupId: string): Promise<void> {
    const group = cachedGroup(groupId);
    if (!group) throw new Error('The group does not exist anymore.');
    for (const pr of group.pullRequests) reviewStore.clearAgentReview(pr.repo, pr.number);
    await updateGroup(groupId, ({ lastReview: _removed, ...rest }) => rest);
}

/**
 * Changes the text of a comment of the last review of a group. Without `body`, removes the comment. The agent comment
 * that waits in the review of its pull request changes in the same way. Throws an error for a wrong ID or an empty text.
 */
export async function editGroupReviewComment(groupId: string, id: string, body: string | undefined): Promise<void> {
    const group = cachedGroup(groupId);
    if (!group) throw new Error('The group does not exist anymore.');
    if (!group.lastReview) throw new Error(`The group "${group.name}" has no review.`);
    const before = reviewComment(group.lastReview, id);
    const now = Date.now();
    // The pure functions check the ID and the text before the save. An error rejects the promise and changes nothing.
    const change = (current: PrGroup): PrGroup => {
        if (!current.lastReview) throw new Error(`The group "${current.name}" has no review.`);
        return {
            ...current,
            lastReview: body === undefined ? withoutComment(current.lastReview, id) : withCommentText(current.lastReview, id, body, now)
        };
    };
    change(group);
    await updateGroup(groupId, change);
    const pr = group.pullRequests.find(item => prKey(item) === before.key);
    if (pr && before.path && before.line && before.side) {
        const match = { path: before.path, line: before.line, side: before.side, body: before.body };
        reviewStore.replaceAgentComment(pr.repo, pr.number, match, body?.trim());
    }
}

/** The result of `sendGroupReviewComments`. */
export interface GroupCommentsSendResult {
    /** The result for each pull request that got comments. */
    results: BatchSendResult[];
    /** The IDs of the comments that an agent got. */
    sent: string[];
}

/**
 * Sends comments of the last review of a group to the agents of their pull requests. Each agent gets only the comments
 * of its pull request, in one prompt. A pull request without a worktree gets a new worktree. Without IDs, all comments
 * that the user did not send yet go. The review marks each comment that an agent got as sent.
 */
export async function sendGroupReviewComments(groupId: string, ids?: readonly string[], push = true): Promise<GroupCommentsSendResult> {
    const group = cachedGroup(groupId);
    if (!group) throw new Error('The group does not exist anymore.');
    if (!group.lastReview) throw new Error(`The group "${group.name}" has no review. Review it with the agent first.`);
    const comments = selectReviewComments(group.lastReview, ids);
    if (comments.length === 0) throw new Error('No comment is left to send. Select the comments to send again.');
    const byKey = new Map<string, GroupReviewComment[]>();
    for (const comment of comments) byKey.set(comment.key, [...(byKey.get(comment.key) ?? []), comment]);
    const missing = [...byKey.keys()].filter(key => !group.pullRequests.some(pr => prKey(pr) === key));
    if (missing.length) throw new Error(`The group has no pull request ${missing.join(', ')} now. Review the group again.`);
    const results = await promptGroupAgents(group, [...byKey.keys()], key => reviewCommentsPrompt(byKey.get(key) ?? []), push);
    const sentKeys = new Set(results.filter(item => !item.error).map(item => item.key));
    const sent = comments.filter(comment => sentKeys.has(comment.key)).map(comment => comment.id);
    if (sent.length) {
        const now = Date.now();
        const idSet = new Set(sent);
        await updateGroup(groupId, current => (current.lastReview ? { ...current, lastReview: withCommentsSent(current.lastReview, idSet, now) } : current));
    }
    return { results, sent };
}
