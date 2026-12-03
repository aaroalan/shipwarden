import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { RepoRef } from '@shared/github';
import type { ProjectsState } from '@shared/projects';
import type { Worktree } from '@shared/worktrees';
import { keyRoots } from '../query-client';

/**
 * The main worktree of the project repository that is a clone of the repository. Null when no project has a clone.
 * Undefined while the check runs. The check runs again when the projects change.
 */
export function useRepoClone(repo: RepoRef, projects: ProjectsState | undefined): string | null | undefined {
    const [clone, setClone] = useState<string | null>();
    useEffect(() => {
        if (!projects) return;
        let current = true;
        window.shipwarden.projects.findRepo(repo).then(
            root => current && setClone(root),
            () => current && setClone(undefined)
        );
        return () => {
            current = false;
        };
    }, [repo, projects]);
    return clone;
}

/**
 * The worktree of the clone that has the branch. Undefined when no worktree has it, or while the list loads.
 * The sidebar writes the worktree lists of the active project into the cache, so a new worktree shows at once.
 */
export function useBranchWorktree(clone: string | null | undefined, branch: string | undefined): Worktree | undefined {
    const { data } = useQuery({
        queryKey: [...keyRoots.worktrees, clone],
        queryFn: () => window.shipwarden.worktrees.list(clone ?? ''),
        enabled: !!clone
    });
    return branch ? data?.find(worktree => worktree.branch === branch) : undefined;
}
