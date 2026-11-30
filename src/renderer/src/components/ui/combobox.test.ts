import { describe, expect, it } from 'vitest';
import { filterGroups, sortedGroups } from './Combobox';

describe('sortedGroups', () => {
    it('sorts the groups and the items in each group in alphabetical order', () => {
        const repos = [
            { owner: 'globex', name: 'web' },
            { owner: 'Acme', name: 'zeta' },
            { owner: 'globex', name: 'API' },
            { owner: 'globex', name: 'app10' },
            { owner: 'globex', name: 'app9' },
            { owner: 'Acme', name: 'alpha' }
        ];
        const groups = sortedGroups(
            repos,
            repo => repo.owner,
            repo => ({ value: `${repo.owner}/${repo.name}`, label: repo.name })
        );
        expect(groups.map(group => [group.label, group.items.map(item => item.label)])).toEqual([
            ['Acme', ['alpha', 'zeta']],
            ['globex', ['API', 'app9', 'app10', 'web']]
        ]);
    });

    it('puts the items without a group first', () => {
        const groups = sortedGroups(
            [{ path: 'b' }, { path: '' }],
            item => item.path,
            item => ({ value: item.path, label: item.path || 'none' })
        );
        expect(groups.map(group => group.label)).toEqual(['', 'b']);
    });
});

describe('filterGroups', () => {
    const groups = [
        { label: '', items: [{ value: 'repo', label: 'repo', detail: 'The name of the repository' }] },
        { label: 'Pull request', items: [{ value: 'pr.author', label: 'pr.author', detail: 'The login of the author' }] }
    ];

    it('finds an item by the words of its detail and by the start of its group', () => {
        expect(filterGroups(groups, 'login').flatMap(group => group.items.map(item => item.value))).toEqual(['pr.author']);
        expect(filterGroups(groups, 'pull').flatMap(group => group.items.map(item => item.value))).toEqual(['pr.author']);
    });

    it('puts a "Use" item first for a valid value that is not in the list', () => {
        const custom = (text: string) => (/^[\w.]+$/.test(text) ? text : undefined);
        expect(filterGroups(groups, 'http.json.id', custom)[0].items).toEqual([{ value: 'http.json.id', label: 'Use "http.json.id"' }]);
        expect(filterGroups(groups, 'repo', custom)[0].items[0].value).toBe('repo');
        expect(filterGroups(groups, 'not valid!', custom)).toEqual([]);
    });
});
