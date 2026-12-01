import { describe, expect, it } from 'vitest';
import { CLI_PROTOCOL } from '@shared/cli';
import type { OpContext } from '../ops/ops-runner';
import { CliActions } from './cli-actions';

describe('CliActions', () => {
    it('runs the operation of the command with the working folder of the CLI', async () => {
        const calls: { name: string; input: Record<string, unknown>; context: OpContext }[] = [];
        const actions = new CliActions({
            run: async (name, input, context) => {
                calls.push({ name, input, context });
                return { message: 'Done.' };
            }
        });
        const signal = new AbortController().signal;
        const result = await actions.handle(
            { protocol: CLI_PROTOCOL, token: 't', command: 'plan.step.add', args: { plan: 'p', title: 'T' }, cwd: '/w/app' },
            signal
        );
        expect(result).toEqual({ message: 'Done.' });
        expect(calls).toEqual([{ name: 'plan.step.add', input: { plan: 'p', title: 'T' }, context: { source: 'cli', cwd: '/w/app', signal } }]);
    });
});
