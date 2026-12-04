import { describe, expect, it } from 'vitest';
import { newGroup } from './pr-groups';
import { groupSections, stackParents, stackRows, type StackFields } from './review-sections';

const repo = { owner: 'Octo', name: 'App' };

function pr(number: number, head: string, base = 'main'): StackFields {
    return { number, headRefName: head, baseRefName: base };
}

describe('stackParents', () => {
    it('finds the pull request whose head branch is the base branch', () => {
        const prs = [pr(1, 'a'), pr(2, 'b', 'a'), pr(3, 'c', 'b')];
        const parents = stackParents(prs);
        expect(parents.get(1)).toBeUndefined();
        expect(parents.get(2)?.number).toBe(1);
        expect(parents.get(3)?.number).toBe(2);
    });

    it('gives no parent when two pull requests have the same head branch', () => {
        const prs = [pr(1, 'main', 'main'), pr(2, 'main', 'main'), pr(3, 'c', 'main')];
        expect(stackParents(prs).size).toBe(0);
    });
});

describe('stackRows', () => {
    it('puts a stacked pull request after its parent and keeps the other order', () => {
        const prs = [pr(3, 'c', 'b'), pr(9, 'x'), pr(1, 'a'), pr(2, 'b', 'a')];
        const rows = stackRows(prs, stackParents(prs));
        expect(rows.map(row => row.pr.number)).toEqual([9, 1, 2, 3]);
        expect(rows.map(row => [row.lineUp, row.lineDown])).toEqual([
            [false, false],
            [false, true],
            [true, true],
            [true, false]
        ]);
    });

    it('keeps the parent of a pull request whose parent is not in the list', () => {
        const all = [pr(1, 'a'), pr(2, 'b', 'a')];
        const rows = stackRows([all[1]], stackParents(all));
        expect(rows[0].parent?.number).toBe(1);
        expect(rows[0].lineUp).toBe(false);
    });

    it('shows each pull request of a loop one time', () => {
        const prs = [pr(1, 'a', 'b'), pr(2, 'b', 'a')];
        expect(stackRows(prs, stackParents(prs)).map(row => row.pr.number)).toEqual([1, 2]);
    });
});

describe('groupSections', () => {
    it('makes a section for each group and puts the other pull requests last', () => {
        const prs = [pr(5, 'e'), pr(2, 'b', 'a'), pr(1, 'a'), pr(7, 'g')];
        const first = {
            ...newGroup(0, 'First', [
                { repo: { owner: 'octo', name: 'app' }, number: 1 },
                { repo, number: 2 }
            ]),
            id: 'g1'
        };
        const second = {
            ...newGroup(0, 'Second', [
                { repo, number: 7 },
                { repo, number: 1 }
            ]),
            id: 'g2'
        };
        const other = { ...newGroup(0, 'Other repository', [{ repo: { owner: 'octo', name: 'api' }, number: 5 }]), id: 'g3' };
        const sections = groupSections(prs, [second, first, other], repo);
        expect(sections.map(section => [section.group?.name, section.rows.map(row => row.pr.number)])).toEqual([
            ['First', [2]],
            ['Second', [1, 7]],
            [undefined, [5]]
        ]);
        expect(sections[0].rows[0].parent?.number).toBe(1);
    });

    it('returns no section without pull requests', () => {
        expect(groupSections([], [], repo)).toEqual([]);
    });
});
