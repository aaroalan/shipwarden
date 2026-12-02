import { describe, expect, it } from 'vitest';
import { isStacked, stackText, walkStack, type StackPullRequest, type StackStep } from './pr-stack';

function pr(number: number, head: string, base: string, extra: Partial<StackPullRequest> = {}): StackPullRequest {
    return {
        number,
        title: `PR ${number}`,
        url: `https://github.com/o/r/pull/${number}`,
        state: 'OPEN',
        isDraft: false,
        baseRefName: base,
        headRefName: head,
        checks: null,
        ...extra
    };
}

/** A fake host: the pull requests of a repository, and the log of the steps. */
function host(prs: StackPullRequest[]) {
    const steps: [string | null, string | null][] = [];
    const fetchStep = async (down: string | null, up: string | null): Promise<StackStep> => {
        steps.push([down, up]);
        return {
            below: down === null ? null : (prs.find(item => item.headRefName === down) ?? null),
            above: up === null ? [] : prs.filter(item => item.state === 'OPEN' && item.baseRefName === up)
        };
    };
    return { fetchStep, steps };
}

describe('walkStack', () => {
    it('finds the pull requests below and above, the bottom first', async () => {
        const a = pr(1, 'a', 'main');
        const b = pr(2, 'b', 'a');
        const c = pr(3, 'c', 'b');
        const d = pr(4, 'd', 'c');
        const { fetchStep, steps } = host([a, b, c, d, pr(9, 'x', 'main')]);
        const stack = await walkStack(b, fetchStep);
        expect(stack.items.map(item => item.number)).toEqual([1, 2, 3, 4]);
        expect(stack.current).toBe(2);
        expect(stack.others).toBe(0);
        // Each step asks for both sides at the same time.
        expect(steps).toEqual([
            ['a', 'b'],
            ['main', 'c'],
            [null, 'd']
        ]);
    });

    it('gives a pull request without neighbors a stack of one', async () => {
        const solo = pr(5, 'solo', 'main');
        const stack = await walkStack(solo, host([solo]).fetchStep);
        expect(stack.items).toEqual([solo]);
        expect(isStacked(stack)).toBe(false);
        expect(stackText(stack)).toBe('Pull request #5 is not in a stack.');
    });

    it('follows the oldest pull request above and counts the others', async () => {
        const a = pr(1, 'a', 'main');
        const { fetchStep } = host([a, pr(7, 'y', 'a'), pr(3, 'x', 'a')]);
        const stack = await walkStack(a, fetchStep);
        expect(stack.items.map(item => item.number)).toEqual([1, 3]);
        expect(stack.others).toBe(1);
    });

    it('shows a merged pull request below, and looks for nothing above a merged pull request', async () => {
        const a = pr(1, 'a', 'main', { state: 'MERGED' });
        const b = pr(2, 'b', 'a', { state: 'MERGED' });
        const { fetchStep, steps } = host([a, b, pr(3, 'c', 'b')]);
        const stack = await walkStack(b, fetchStep);
        expect(stack.items.map(item => item.number)).toEqual([1, 2]);
        expect(steps.every(([, up]) => up === null)).toBe(true);
    });

    it('stops at a loop of branches', async () => {
        const a = pr(1, 'a', 'b');
        const b = pr(2, 'b', 'a');
        const stack = await walkStack(a, host([a, b]).fetchStep);
        expect(stack.items.map(item => item.number)).toEqual([2, 1]);
    });

    it('writes the stack for the CLI, the top first', async () => {
        const a = pr(1, 'a', 'main', { state: 'MERGED' });
        const b = pr(2, 'b', 'a', { checks: 'SUCCESS' });
        const c = pr(3, 'c', 'b', { isDraft: true });
        const stack = await walkStack(b, host([a, b, c]).fetchStep);
        expect(stackText(stack).split('\n')).toEqual([
            'Stack of 3 pull requests, the top first:',
            '  #3  PR 3  [draft]  c → b',
            '→ #2  PR 2  [open, checks success]  b → a',
            '  #1  PR 1  [merged]  a → main'
        ]);
    });
});
