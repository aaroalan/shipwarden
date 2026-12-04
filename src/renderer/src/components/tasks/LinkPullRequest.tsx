import { useMemo, useState } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import type { BranchSummary } from '@shared/github';
import { parsePullRequestLink } from '@shared/pr-groups';
import { taskLinkOf, type Task } from '@shared/tasks';
import { pullRequestsOfTask } from '@shared/task-pull-requests';
import { linkPullRequests, usePullRequestLinks } from '../../app/task-links';
import { pullRequestQuery } from '../../github/review-store';
import { branchSummariesQuery } from '../../github/use-branch-status';
import { Combobox, type ComboboxGroup } from '../ui';

interface Props {
    task: Task;
    connectionId: string;
    pluginId: string;
    /** The repositories of all projects. The list shows their open pull requests. */
    repos: readonly string[];
    repoLabel(repo: string): string;
    disabled?: boolean;
    act(action: () => Promise<void>): void;
}

/**
 * A searchable list of the open pull requests of the projects. A choice links the pull request to the task. The search
 * also takes a web address or "owner/name#number", for a pull request of another repository. `shipwarden task pr link`
 * and the MCP tool task_pr_link do the same.
 */
export function LinkPullRequest({ task, connectionId, pluginId, repos, repoLabel, disabled, act }: Props) {
    const client = useQueryClient();
    // The open pull requests load when the list opens for the first time. The sidebar has them for the active project.
    const [opened, setOpened] = useState(false);
    const summaries = useQueries({ queries: repos.map(repo => ({ ...branchSummariesQuery(repo), enabled: opened, refetchInterval: false as const })) });
    const { state } = usePullRequestLinks();
    const linked = useMemo(() => new Set(pullRequestsOfTask(state, connectionId, task).map(link => link.pullRequest.url)), [state, connectionId, task]);

    const groups: ComboboxGroup[] = repos.flatMap((repo, index) => {
        const data: Record<string, BranchSummary> | undefined = summaries[index]?.data;
        const items = Object.entries(data ?? {})
            .filter(([, pr]) => !linked.has(pr.url))
            .map(([branch, pr]) => ({ value: `${repo}\n${pr.url}`, label: `#${pr.number} ${pr.title ?? branch}`, detail: branch }));
        return items.length > 0 ? [{ label: repoLabel(repo), items }] : [];
    });

    const choose = (value: string) => {
        // A value from the list is "<local repository>\n<address>". A typed value is only the address.
        const [first, second] = value.split('\n');
        const repo = second ? first : undefined;
        const address = second ?? first;
        act(async () => {
            const ref = parsePullRequestLink(address);
            if (!ref) throw new Error(`"${address}" is not a pull request. Paste its web address, or type "owner/name#number".`);
            const pr = await client.fetchQuery(pullRequestQuery(ref.repo, ref.number));
            await linkPullRequests(client, [
                {
                    task: taskLinkOf(task, connectionId, pluginId),
                    pullRequest: { repo: ref.repo, number: ref.number, url: pr.url, ...(pr.title ? { title: pr.title } : {}) },
                    ...(repo ? { repo } : {}),
                    ...(pr.headRefName ? { branch: pr.headRefName } : {}),
                    source: 'manual',
                    createdAt: Date.now()
                }
            ]);
        });
    };

    return (
        <Combobox
            value={undefined}
            groups={groups}
            placeholder="Link pull request"
            searchPlaceholder="Search, or paste a pull request address"
            title="Link a pull request to the task. The progress then shows it."
            aria-label="Link a pull request"
            disabled={disabled}
            onOpen={() => setOpened(true)}
            customValue={query => (parsePullRequestLink(query) ? query.trim() : undefined)}
            onChange={choose}
        />
    );
}
