import type { PullRequestState, RepoRef } from '@shared/github';
import type { StackPullRequest, StackStep } from '@shared/pr-stack';
import type { GitHubClient } from './github-client';

// One step of the walk of a stack (see `walkStack`). The query asks for few fields, so GitHub answers quickly.

const STACK_PR_FIELDS = `fragment StackPr on PullRequest {
  number title url state isDraft headRefName baseRefName isCrossRepository
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
}`;

/**
 * The pull requests next to two branches. GitHub needs a value for each variable, also for a side that `@include`
 * skips, so the caller sends an empty text for that side.
 */
export const STACK_STEP_QUERY = `query($owner: String!, $name: String!, $down: String!, $up: String!, $hasDown: Boolean!, $hasUp: Boolean!) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef { name }
    below: pullRequests(headRefName: $down, states: [OPEN, MERGED], first: 5, orderBy: { field: CREATED_AT, direction: DESC }) @include(if: $hasDown) {
      nodes { ...StackPr }
    }
    upHeads: pullRequests(headRefName: $up, states: [OPEN, MERGED]) @include(if: $hasUp) {
      totalCount
    }
    above: pullRequests(baseRefName: $up, states: OPEN, first: 10, orderBy: { field: CREATED_AT, direction: ASC }) @include(if: $hasUp) {
      nodes { ...StackPr }
    }
  }
}
${STACK_PR_FIELDS}`;

interface GraphQlStackPr {
    number: number;
    title: string;
    url: string;
    state: PullRequestState;
    isDraft: boolean;
    headRefName: string;
    baseRefName: string;
    isCrossRepository: boolean;
    commits: {
        nodes: { commit: { statusCheckRollup: { state: string } | null } }[];
    };
}

function mapStackPr(node: GraphQlStackPr): StackPullRequest {
    return {
        number: node.number,
        title: node.title,
        url: node.url,
        state: node.state,
        isDraft: node.isDraft,
        headRefName: node.headRefName,
        baseRefName: node.baseRefName,
        checks: node.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null
    };
}

/**
 * Returns the pull request whose head branch is `down`, and the open pull requests whose base branch is `up`. A pull
 * request from a fork is never below, because its branch is not in this repository.
 *
 * A long-lived branch is never part of a stack. The default branch is long-lived. A branch that is the head of two or
 * more pull requests is also long-lived, for example `dev` in a release flow (`main ← dev`, many times). Without this
 * check, a pull request to `main` finds the merge of `main` back into `dev` below it.
 */
export async function fetchStackStep(client: GitHubClient, repo: RepoRef, down: string | null, up: string | null): Promise<StackStep> {
    const data = await client.graphql<{
        repository: {
            defaultBranchRef?: { name: string } | null;
            below?: { nodes: GraphQlStackPr[] };
            upHeads?: { totalCount: number };
            above?: { nodes: GraphQlStackPr[] };
        } | null;
    }>(STACK_STEP_QUERY, {
        owner: repo.owner,
        name: repo.name,
        down: down ?? '',
        up: up ?? '',
        hasDown: down !== null,
        hasUp: up !== null
    });
    const defaultBranch = data.repository?.defaultBranchRef?.name ?? null;
    const below = (data.repository?.below?.nodes ?? []).filter(node => !node.isCrossRepository);
    const downIsLongLived = down === defaultBranch || below.length > 1;
    const pick = downIsLongLived ? undefined : below[0];
    // The current pull request is one of the pull requests with the head branch `up`.
    const upIsLongLived = up === defaultBranch || (data.repository?.upHeads?.totalCount ?? 0) > 1;
    const above = upIsLongLived ? [] : (data.repository?.above?.nodes ?? []);
    return {
        below: pick ? mapStackPr(pick) : null,
        above: above.map(mapStackPr)
    };
}
