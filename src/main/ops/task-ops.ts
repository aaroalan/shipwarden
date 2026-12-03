import type { ConnectionInfo, Task, TaskCollection, TaskComment, TaskSource, TaskStatus } from '@shared/tasks';
import { CliError } from '../cli/cli-server';
import { clip, MAX_COMMENTS, matchStatus, taskSummary } from '../mcp/tools';
import type { OpCall, OpHandler } from './ops-runner';

/** The most tasks that task.list returns. */
const MAX_LIST = 100;

/** The enabled connection of the "connection" value, else the selected connection, else the only enabled connection. */
export async function connectionOf(call: OpCall): Promise<ConnectionInfo> {
    const enabled = (await call.service.tasks.connections()).filter(connection => connection.enabled);
    if (enabled.length === 0) throw new CliError('notFound', 'No task manager is connected. Connect one in Settings › Task managers.');
    const names = enabled.map(connection => `"${connection.name}" (${connection.id})`).join(', ');
    const wanted = call.text('connection');
    if (wanted) {
        const lower = wanted.trim().toLowerCase();
        const found = enabled.find(connection => connection.id === wanted) ?? enabled.find(connection => connection.name.trim().toLowerCase() === lower);
        if (!found) throw new CliError('notFound', `No task manager connection has the ID or the name "${wanted}". The connections are: ${names}.`);
        return found;
    }
    const selected = await call.service.tasks.selectedConnection();
    const found = enabled.find(connection => connection.id === selected) ?? (enabled.length === 1 ? enabled[0] : undefined);
    if (!found) throw new CliError('badRequest', `Give the task manager connection. The connections are: ${names}.`);
    return found;
}

/** The task of the "task" value in its connection, else the task of the worktree. */
async function taskRefOf(call: OpCall): Promise<{ connectionId: string; taskId: string; source: TaskSource }> {
    const taskId = call.text('task');
    let connectionId: string;
    if (taskId) {
        connectionId = (await connectionOf(call)).id;
    } else {
        const worktree = await call.target();
        const link = (await call.service.tasks.links())[worktree.path];
        if (!link)
            throw new CliError('notFound', `The worktree "${worktree.name}" has no task. Give the task ID, or link a task to the worktree in ShipWarden.`);
        connectionId = link.connectionId ?? link.pluginId;
        return { connectionId, taskId: link.taskId, source: await call.service.tasks.source(connectionId) };
    }
    return { connectionId, taskId, source: await call.service.tasks.source(connectionId) };
}

async function collectionOf(call: OpCall, connectionId: string): Promise<string> {
    const collection = call.text('collection') ?? (await call.service.tasks.selectedCollection(connectionId));
    if (!collection) throw new CliError('badRequest', 'Give the collection. Use task.connections with "collections" to get the IDs.');
    return collection;
}

function request<T>(call: OpCall, connectionId: string, method: string, params: unknown): Promise<T> {
    return call.service.tasks.request<T>(connectionId, method, params);
}

/** The status of a task by its name or ID. A wrong name gives the list of the statuses. */
export async function statusOf(
    call: OpCall,
    connectionId: string,
    source: TaskSource,
    wanted: string,
    params: { id?: string; collection?: string }
): Promise<TaskStatus> {
    if (!source.capabilities.statuses && !source.capabilities.statusOrder)
        throw new CliError('badRequest', `${source.name} cannot change the status of a task.`);
    const statuses =
        params.collection && source.capabilities.statusOrder
            ? (await request<{ statuses: TaskStatus[] }>(call, connectionId, 'tasks/statusOrder', { collection: params.collection })).statuses
            : await request<TaskStatus[]>(call, connectionId, 'tasks/statuses', params.id ? { id: params.id } : {});
    const status = matchStatus(statuses ?? [], wanted);
    if (!status) {
        const names = (statuses ?? []).map(item => `"${item.name}"`).join(', ');
        throw new CliError('badRequest', `The task has no status "${wanted}". The statuses are: ${names || 'none'}.`);
    }
    return status;
}

export function taskLabel(task: Pick<Task, 'key' | 'title'>): string {
    return task.key ? `${task.key} "${clip(task.title, 80)}"` : `"${clip(task.title, 80)}"`;
}

function taskLines(task: Task): string[] {
    const lines = [`${task.key ? `${task.key}: ` : ''}${task.title}`, `Status: ${task.status?.name ?? 'unknown'}`];
    if (task.url) lines.push(task.url);
    return lines;
}

/** The task of a new worktree (worktree.create), for the page request and the approval summary. */
export interface WorktreeTask {
    page: { connectionId: string; pluginId: string; id: string; status?: string | null };
    /** The text for the approval summary, for example ` for ENG-1, and move ENG-1 to "In progress"`. */
    summary: string;
}

/**
 * Reads the "task", "taskStatus" and "keepTaskStatus" values of worktree.create. Returns undefined without a task.
 * Checks the task and the status before the approval, so that a wrong value fails without a dialog.
 */
export async function worktreeTaskOf(call: OpCall): Promise<WorktreeTask | undefined> {
    const taskId = call.text('task');
    const wantedStatus = call.text('taskStatus');
    const keep = call.flag('keepTaskStatus') === true;
    if (!taskId) {
        if (wantedStatus || keep) throw new CliError('badRequest', 'Give "task" with "taskStatus" or "keepTaskStatus".');
        return undefined;
    }
    if (wantedStatus && keep) throw new CliError('badRequest', 'Give "taskStatus" or "keepTaskStatus", not both.');
    const connection = await connectionOf(call);
    const source = await call.service.tasks.source(connection.id);
    const task = await request<Task>(call, connection.id, 'tasks/get', { id: taskId });
    const label = task.key ?? clip(task.title, 80);
    const page = { connectionId: connection.id, pluginId: connection.pluginId, id: task.id ?? taskId };
    if (keep) return { page: { ...page, status: null }, summary: ` for ${label}. ${label} keeps its status` };
    if (wantedStatus) {
        if (!source.capabilities.update || !source.capabilities.statuses)
            throw new CliError('badRequest', `${source.name} cannot change the status of a task. Remove "taskStatus".`);
        const status = await statusOf(call, connection.id, source, wantedStatus, { id: page.id });
        return { page: { ...page, status: status.name }, summary: ` for ${label}, and move ${label} to "${status.name}"` };
    }
    const start = connection.startStatus;
    return { page, summary: start ? ` for ${label}, and move ${label} to the start status "${start}"` : ` for ${label}` };
}

export const TASK_OPS: Record<string, OpHandler> = {
    async 'task.connections'(call) {
        const enabled = (await call.service.tasks.connections()).filter(connection => connection.enabled);
        const withCollections = call.flag('collections') === true;
        const connections = [];
        for (const connection of enabled) {
            let collections: TaskCollection[] | undefined;
            let error: string | undefined;
            if (withCollections) {
                try {
                    collections = await request<TaskCollection[]>(call, connection.id, 'collections/list', {});
                } catch (cause) {
                    error = cause instanceof Error ? cause.message : String(cause);
                }
            }
            const selected = await call.service.tasks.selectedCollection(connection.id);
            connections.push({
                id: connection.id,
                name: connection.name,
                plugin: connection.pluginId,
                ...(selected ? { selectedCollection: selected } : {}),
                ...(collections ? { collections: collections.map(item => ({ id: item.id, name: item.name, ...(item.path ? { path: item.path } : {}) })) } : {}),
                ...(error ? { error } : {})
            });
        }
        const message = connections.length
            ? connections
                  .map(connection =>
                      [
                          `${connection.name}  (${connection.id}, ${connection.plugin})`,
                          ...(connection.collections ?? []).map(item => `    ${item.id}  ${item.path ? `${item.path} / ` : ''}${item.name}`),
                          ...(connection.error ? [`    The collections did not load: ${connection.error}`] : [])
                      ].join('\n')
                  )
                  .join('\n')
            : 'No task manager is connected. Connect one in Settings › Task managers.';
        return { message, connections };
    },

    async 'task.list'(call) {
        const connection = await connectionOf(call);
        const collection = await collectionOf(call, connection.id);
        const result = await request<{ tasks: Task[]; nextCursor?: string }>(call, connection.id, 'tasks/list', {
            collection,
            ...(call.text('filter') ? { filter: call.text('filter') } : {}),
            ...(call.text('query') ? { query: call.text('query') } : {})
        });
        const tasks = (result?.tasks ?? []).slice(0, MAX_LIST);
        const message = tasks.length
            ? tasks.map(task => `${task.id}  ${task.key ? `${task.key}  ` : ''}${task.title}  [${task.status?.name ?? ''}]`).join('\n')
            : 'No tasks.';
        return {
            message,
            connection: connection.id,
            collection,
            tasks: tasks.map(task => ({
                id: task.id,
                ...(task.key ? { key: task.key } : {}),
                title: task.title,
                status: task.status?.name,
                ...(task.url ? { url: task.url } : {})
            })),
            ...(result?.nextCursor || (result?.tasks?.length ?? 0) > MAX_LIST ? { more: true } : {})
        };
    },

    async 'task.get'(call) {
        const { connectionId, taskId, source } = await taskRefOf(call);
        const task = await request<Task>(call, connectionId, 'tasks/get', { id: taskId });
        const comments = source.capabilities.comments ? await request<TaskComment[]>(call, connectionId, 'comments/list', { taskId }) : [];
        const lines = taskLines(task);
        if (task.description) lines.push('', task.description);
        const newest = (comments ?? []).slice(-MAX_COMMENTS);
        if (newest.length) lines.push('', 'Comments:', ...newest.map(comment => `- ${comment.author?.name ?? 'Unknown'}: ${comment.body}`));
        return {
            message: lines.join('\n'),
            connection: connectionId,
            task: taskSummary(task),
            comments: newest.map(comment => ({
                ...(comment.author ? { author: comment.author.name } : {}),
                ...(comment.createdAt ? { createdAt: comment.createdAt } : {}),
                body: comment.body
            }))
        };
    },

    async 'task.create'(call) {
        const connection = await connectionOf(call);
        const source = await call.service.tasks.source(connection.id);
        if (!source.capabilities.create) throw new CliError('badRequest', `${connection.name} cannot create tasks.`);
        const parent = call.text('parent');
        if (parent && !source.capabilities.subtasks) throw new CliError('badRequest', `${connection.name} cannot create subtasks.`);
        const collection = await collectionOf(call, connection.id);
        const title = call.text('title')?.trim() ?? '';
        const wantedStatus = call.text('status');
        const status = wantedStatus ? await statusOf(call, connection.id, source, wantedStatus, { collection }) : undefined;
        await call.approve(`Create the task "${clip(title, 80)}" in ${connection.name}`);
        const task = await request<Task>(call, connection.id, 'tasks/create', {
            collection,
            title,
            ...(call.text('description') ? { description: call.text('description') } : {}),
            ...(status ? { status: status.id } : {}),
            ...(parent ? { parent } : {})
        });
        return { message: `Created the task.\n${taskLines(task).join('\n')}`, connection: connection.id, task: taskSummary(task) };
    },

    async 'task.update'(call) {
        const { connectionId, taskId, source } = await taskRefOf(call);
        const title = call.text('title');
        const description = call.input.description as string | undefined;
        const wantedStatus = call.text('status');
        if (title === undefined && description === undefined && !wantedStatus)
            throw new CliError('badRequest', 'Give a value to change: the title, the description, or the status.');
        if ((title !== undefined || description !== undefined) && !source.capabilities.edit) {
            throw new CliError('badRequest', `${source.name} cannot change the title or the description of a task.`);
        }
        if (!source.capabilities.update) throw new CliError('badRequest', `${source.name} cannot change tasks.`);
        const current = await request<Task>(call, connectionId, 'tasks/get', { id: taskId });
        const status = wantedStatus ? await statusOf(call, connectionId, source, wantedStatus, { id: taskId }) : undefined;
        const parts = [
            ...(title !== undefined ? ['title'] : []),
            ...(description !== undefined ? ['description'] : []),
            ...(status ? [`status "${status.name}"`] : [])
        ];
        await call.approve(`Change ${parts.join(', ')} of ${taskLabel(current)}`);
        const updated = await request<Task | undefined>(call, connectionId, 'tasks/update', {
            id: taskId,
            ...(title !== undefined ? { title } : {}),
            ...(description !== undefined ? { description } : {}),
            ...(status ? { status: status.id } : {})
        });
        const patch: Partial<Task> = {
            ...(title !== undefined ? { title: updated?.title ?? title } : {}),
            ...(description !== undefined ? { description: updated?.description ?? description } : {}),
            ...(status ? { status: updated?.status ?? status } : {})
        };
        call.service.tasks.changed(connectionId, taskId, patch);
        const task = updated ?? { ...current, ...patch };
        return { message: `Changed ${parts.join(', ')}.\n${taskLines(task).join('\n')}`, connection: connectionId, task: taskSummary(task) };
    },

    async 'task.status'(call) {
        const { connectionId, taskId, source } = await taskRefOf(call);
        if (!source.capabilities.update || !source.capabilities.statuses)
            throw new CliError('badRequest', `${source.name} cannot change the status of a task.`);
        const status = await statusOf(call, connectionId, source, call.text('status') ?? '', { id: taskId });
        const current = await request<Task>(call, connectionId, 'tasks/get', { id: taskId });
        await call.approve(`Move ${taskLabel(current)} to "${status.name}"`);
        const updated = await request<Task | undefined>(call, connectionId, 'tasks/update', { id: taskId, status: status.id });
        const newStatus = updated?.status ?? status;
        call.service.tasks.changed(connectionId, taskId, { status: newStatus });
        return { message: `Moved ${current.key ?? current.title} to "${newStatus.name}".`, task: current.key ?? current.title, status: newStatus.name };
    },

    async 'task.comment'(call) {
        const { connectionId, taskId, source } = await taskRefOf(call);
        if (!source.capabilities.comments) throw new CliError('badRequest', `${source.name} cannot add comments.`);
        const body = call.text('body') ?? '';
        const current = await request<Task>(call, connectionId, 'tasks/get', { id: taskId });
        await call.approve(`Comment on ${taskLabel(current)}: ${clip(body)}`);
        const comment = await request<TaskComment>(call, connectionId, 'comments/create', { taskId, body });
        return { message: `Added the comment to ${current.key ?? current.title}.`, task: current.key ?? current.title, comment: { id: comment?.id, body } };
    }
};
