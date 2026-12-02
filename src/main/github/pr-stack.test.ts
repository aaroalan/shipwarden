import { describe, expect, it } from 'vitest';
import { fakeClient } from './fake-client';
import { fetchStackStep } from './pr-stack';

const repo = { owner: 'acme', name: 'api' };

const node = (number: number, state: string, extra: Record<string, unknown> = {}) => ({
    number,
    title: `PR ${number}`,
    url: `https://github.com/acme/api/pull/${number}`,
    state,
    isDraft: false,
    headRefName: `h${number}`,
    baseRefName: 'main',
    isCrossRepository: false,
    commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] },
    ...extra
});

describe('fetchStackStep', () => {
    it('asks for both sides in one request, and skips a fork below', async () => {
        const { client, calls } = fakeClient(() => ({
            repository: {
                below: {
                    nodes: [node(3, 'OPEN'), node(9, 'OPEN', { isCrossRepository: true })]
                },
                above: { nodes: [node(6, 'OPEN', { commits: { nodes: [] } })] }
            }
        }));
        const step = await fetchStackStep(client, repo, 'feature', 'top');
        expect(calls).toHaveLength(1);
        expect(calls[0].body).toEqual({
            owner: 'acme',
            name: 'api',
            down: 'feature',
            up: 'top',
            hasDown: true,
            hasUp: true
        });
        expect(step.below).toMatchObject({ number: 3, checks: 'SUCCESS' });
        expect(step.above).toEqual([expect.objectContaining({ number: 6, checks: null })]);
    });

    it('skips a side without a branch, and never puts a fork below', async () => {
        const { client, calls } = fakeClient(() => ({
            repository: {
                below: { nodes: [node(9, 'OPEN', { isCrossRepository: true })] }
            }
        }));
        const step = await fetchStackStep(client, repo, 'feature', null);
        expect(calls[0].body).toMatchObject({ up: '', hasUp: false });
        expect(step).toEqual({ below: null, above: [] });
    });

    it('stops at the default branch on both sides', async () => {
        const { client } = fakeClient(() => ({
            repository: {
                defaultBranchRef: { name: 'main' },
                below: {
                    nodes: [node(295, 'MERGED', { headRefName: 'main', baseRefName: 'dev' })]
                },
                upHeads: { totalCount: 1 },
                above: { nodes: [node(6, 'OPEN', { baseRefName: 'main' })] }
            }
        }));
        expect(await fetchStackStep(client, repo, 'main', 'main')).toEqual({
            below: null,
            above: []
        });
    });

    it('stops at a branch that is the head of two or more pull requests', async () => {
        const { client } = fakeClient(() => ({
            repository: {
                defaultBranchRef: { name: 'main' },
                below: {
                    nodes: [node(297, 'MERGED', { headRefName: 'dev' }), node(250, 'MERGED', { headRefName: 'dev' })]
                },
                upHeads: { totalCount: 3 },
                above: { nodes: [node(6, 'OPEN', { baseRefName: 'dev' })] }
            }
        }));
        expect(await fetchStackStep(client, repo, 'dev', 'dev')).toEqual({
            below: null,
            above: []
        });
    });

    it('keeps a feature branch with one pull request', async () => {
        const { client } = fakeClient(() => ({
            repository: {
                defaultBranchRef: { name: 'main' },
                below: { nodes: [node(4, 'MERGED')] },
                upHeads: { totalCount: 1 },
                above: { nodes: [node(6, 'OPEN', { baseRefName: 'h5' })] }
            }
        }));
        const step = await fetchStackStep(client, repo, 'h4', 'h5');
        expect(step.below).toMatchObject({ number: 4 });
        expect(step.above).toEqual([expect.objectContaining({ number: 6 })]);
    });
});
