import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { RepoRef } from '@shared/github';
import type { TaskLink } from '@shared/tasks';
import { taskKeyOf, tasksOfPullRequest } from '@shared/task-pull-requests';
import { linkPullRequests, usePullRequestLinks, useTaskLinks } from '../../app/task-links';
import { loadCollectionTasks } from '../../automations/engine';
import { keyRoots } from '../../query-client';
import { errorText } from '../../util';
import { Combobox, type ComboboxGroup, type ControlSize } from '../ui';

const api = window.shipwarden;

interface Props {
    pullRequest: { repo: RepoRef; number: number; url: string; title?: string; headRefName?: string };
    /** The main worktree of the local repository of the pull request, when ShipWarden has one. */
    localRepo?: string;
    size?: ControlSize;
    onError(message: string): void;
}

/** The text of a task in the list. */
function taskLabel(task: Pick<TaskLink, 'key' | 'title'>): string {
    return task.key ? `${task.key} ${task.title}` : task.title;
}

/**
 * A searchable list of tasks. A choice links the task to the pull request. The list has the tasks of the worktrees,
 * and the open tasks of the collection that the Tasks view showed last. `shipwarden task pr link` and the MCP tool
 * task_pr_link do the same from the task side.
 */
export function LinkTask({ pullRequest, localRepo, size, onError }: Props) {
    const client = useQueryClient();
    const worktreeTasks = useTaskLinks();
    const { state } = usePullRequestLinks();
    // The tasks of the collection load when the list opens for the first time.
    const [opened, setOpened] = useState(false);
    const collection = useQuery({
        queryKey: [...keyRoots.tasks, 'linkTask'],
        queryFn: async () => {
            const connectionId = await api.tasks.selectedConnection();
            const collectionId = connectionId ? await api.tasks.selectedCollection(connectionId) : undefined;
            if (!connectionId || !collectionId) return undefined;
            const { source, tasks } = await loadCollectionTasks(connectionId, collectionId);
            const open = tasks.filter(task => task.status.category !== 'done' && task.status.category !== 'canceled');
            return {
                name: source.name,
                tasks: open.map(
                    (task): TaskLink => ({
                        connectionId,
                        pluginId: source.pluginId,
                        taskId: task.id,
                        title: task.title,
                        ...(task.key ? { key: task.key } : {}),
                        ...(task.url ? { url: task.url } : {})
                    })
                )
            };
        },
        enabled: opened,
        staleTime: 5 * 60_000
    });

    const linked = useMemo(() => new Set(tasksOfPullRequest(state, pullRequest).map(link => taskKeyOf(link.task))), [state, pullRequest]);
    const { groups, byValue } = useMemo(() => {
        const found = new Map<string, TaskLink>();
        const itemsOf = (tasks: readonly TaskLink[]) =>
            tasks
                .filter(task => {
                    const key = taskKeyOf(task);
                    if (linked.has(key) || found.has(key)) return false;
                    found.set(key, task);
                    return true;
                })
                .map(task => ({ value: taskKeyOf(task), label: taskLabel(task) }));
        const list: ComboboxGroup[] = [
            { label: 'Tasks of worktrees', items: itemsOf(Object.values(worktreeTasks)) },
            { label: collection.data?.name ?? 'Open tasks', items: itemsOf(collection.data?.tasks ?? []) }
        ].filter(group => group.items.length > 0);
        return { groups: list, byValue: found };
    }, [worktreeTasks, collection.data, linked]);

    const choose = (value: string) => {
        const task = byValue.get(value);
        if (!task) return;
        linkPullRequests(client, [
            {
                task,
                pullRequest: {
                    repo: pullRequest.repo,
                    number: pullRequest.number,
                    url: pullRequest.url,
                    ...(pullRequest.title ? { title: pullRequest.title } : {})
                },
                ...(localRepo ? { repo: localRepo } : {}),
                ...(pullRequest.headRefName ? { branch: pullRequest.headRefName } : {}),
                source: 'manual',
                createdAt: Date.now()
            }
        ]).catch(err => onError(errorText(err)));
    };

    return (
        <Combobox
            value={undefined}
            groups={groups}
            size={size}
            placeholder="Link task"
            searchPlaceholder={collection.isFetching ? 'Loading the tasks…' : 'Search tasks'}
            title="Link a task to this pull request. The task then shows the progress of the pull request."
            aria-label="Link a task"
            onOpen={() => setOpened(true)}
            onChange={choose}
        />
    );
}
