import type { RepoRef } from './github';
import { prKey, type PrGroup } from './pr-groups';

/**
 * The sections of the pull request list of a repository in the Review view. A section holds the pull requests of one
 * PR group. The pull requests in no group go into the last section. In a section, a stacked pull request comes after
 * the pull request that it stacks on.
 *
 * The functions of this module use no Electron API and no browser API.
 */

/** The fields of a pull request that find its stack. */
export interface StackFields {
    number: number;
    headRefName: string;
    baseRefName: string;
}

/** One row of a section. */
export interface SectionRow<T> {
    pr: T;
    /** The pull request that this pull request stacks on. It can be in a different section. */
    parent?: T;
    /** True when the parent is in the same section. The row then shows a line up to its parent. */
    lineUp: boolean;
    /** True when a pull request of the same section stacks on this pull request. */
    lineDown: boolean;
}

/** A section of the list. */
export interface PrSection<T> {
    /** The PR group of the section. Undefined for the section of the pull requests in no group. */
    group?: Pick<PrGroup, 'id' | 'name'>;
    rows: SectionRow<T>[];
}

/**
 * Returns the pull request that each pull request stacks on, by the number of the pull request. A pull request stacks
 * on the pull request whose head branch is its base branch. A head branch of more than one pull request (for example
 * "main" of two forks) gives no parent, because the parent is not certain.
 */
export function stackParents<T extends StackFields>(prs: readonly T[]): Map<number, T> {
    const byHead = new Map<string, T | null>();
    for (const pr of prs) byHead.set(pr.headRefName, byHead.has(pr.headRefName) ? null : pr);
    const parents = new Map<number, T>();
    for (const pr of prs) {
        const parent = byHead.get(pr.baseRefName);
        if (parent && parent.number !== pr.number && parent.headRefName !== parent.baseRefName) parents.set(pr.number, parent);
    }
    return parents;
}

/**
 * Returns the rows of the pull requests. A pull request comes after the pull request that it stacks on, when that pull
 * request is in the list. The other pull requests keep the order of the list.
 */
export function stackRows<T extends StackFields>(prs: readonly T[], parents: ReadonlyMap<number, T>): SectionRow<T>[] {
    const numbers = new Set(prs.map(pr => pr.number));
    const children = new Map<number, T[]>();
    for (const pr of prs) {
        const parent = parents.get(pr.number);
        if (parent && numbers.has(parent.number)) children.set(parent.number, [...(children.get(parent.number) ?? []), pr]);
    }
    const rows: SectionRow<T>[] = [];
    const done = new Set<number>();
    const visit = (pr: T) => {
        if (done.has(pr.number)) return;
        done.add(pr.number);
        const parent = parents.get(pr.number);
        const below = children.get(pr.number) ?? [];
        rows.push({ pr, parent, lineUp: !!parent && numbers.has(parent.number), lineDown: below.length > 0 });
        for (const child of below) visit(child);
    };
    for (const pr of prs) {
        const parent = parents.get(pr.number);
        if (!parent || !numbers.has(parent.number)) visit(pr);
    }
    // A loop of stacked pull requests has no first pull request. Its pull requests come last, in the order of the list.
    for (const pr of prs) visit(pr);
    return rows;
}

/**
 * Puts the pull requests of a repository into sections by PR group. A pull request in more than one group goes into
 * the first group of the list. The order of the sections is the order of their first pull request in `prs`. The
 * section of the pull requests in no group comes last.
 */
export function groupSections<T extends StackFields>(
    prs: readonly T[],
    groups: readonly PrGroup[],
    repo: RepoRef,
    parents: ReadonlyMap<number, T> = stackParents(prs)
): PrSection<T>[] {
    const owners = new Map<string, PrGroup>();
    for (const group of groups) {
        for (const pr of group.pullRequests) {
            const key = prKey(pr).toLowerCase();
            if (!owners.has(key)) owners.set(key, group);
        }
    }
    const grouped = new Map<string, { group: PrGroup; prs: T[] }>();
    const rest: T[] = [];
    for (const pr of prs) {
        const group = owners.get(prKey({ repo, number: pr.number }).toLowerCase());
        if (!group) {
            rest.push(pr);
            continue;
        }
        const entry = grouped.get(group.id) ?? { group, prs: [] };
        entry.prs.push(pr);
        grouped.set(group.id, entry);
    }
    const sections: PrSection<T>[] = [...grouped.values()].map(entry => ({
        group: { id: entry.group.id, name: entry.group.name },
        rows: stackRows(entry.prs, parents)
    }));
    if (rest.length > 0) sections.push({ rows: stackRows(rest, parents) });
    return sections;
}
