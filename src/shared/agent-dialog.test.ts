import { describe, expect, it } from 'vitest';
import { ARROW_DOWN, ARROW_UP, agentDialogOf, arrowKeysTo, choicesText } from './agent-dialog';

const CLAUDE_PERMISSION = [
    '⏺ Bash(git status)',
    '',
    '╭──────────────────────────────────────────────────────────────╮',
    '│ Bash command                                                  │',
    '│                                                               │',
    '│   git status                                                  │',
    '│   Show the state of the worktree                              │',
    '│                                                               │',
    '│ Do you want to proceed?                                       │',
    '│ ❯ 1. Yes                                                      │',
    "│   2. Yes, and don't ask again for git status commands         │",
    '│   3. No, and tell Claude what to do differently (esc)         │',
    '╰──────────────────────────────────────────────────────────────╯'
].join('\n');

/** The screen of Claude Code 2.1 with a permission prompt, from a real session. */
const CLAUDE_PERMISSION_2_1 = [
    '⏺ Bash(mv hello.txt hi.txt && ls)',
    '  ⎿  Waiting…',
    '',
    '─'.repeat(110),
    ' Bash command',
    ' Rename hello.txt to hi.txt',
    '',
    '╌'.repeat(110),
    ' mv hello.txt hi.txt && ls',
    '╌'.repeat(110),
    '',
    ' Do you want to proceed?',
    ' ❯ 1. Yes',
    '   2. Yes, and always allow access to /tmp/dlg from this project',
    '   3. Yes, and switch to auto mode · auto mode handles these prompts for you',
    '   4. No',
    '',
    ' Esc to cancel · Tab to amend'
].join('\n');

/** The folder trust question of Claude Code 2.1, from a real session. Its choices have no numbers. */
const CLAUDE_TRUST = [
    '─'.repeat(110),
    ' Accessing workspace:',
    '',
    ' /tmp/dlg',
    '',
    ' Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open',
    " source project, or work from your team). If not, take a moment to review what's in this folder first.",
    '',
    " Claude Code'll be able to read, edit, and execute files here.",
    '',
    ' Security guide',
    '',
    ' ❯ No, exit',
    '   Yes, I trust this folder',
    '',
    ' Enter to confirm · Esc to cancel'
].join('\n');

/** A permission prompt of Claude Code 2.1 in 64 columns, from a real session. Two labels wrap. */
const CLAUDE_WRAPPED = [
    '────────────────────────────────────────────────────────────────',
    ' Bash command',
    ' Rename hello.txt to hi.txt',
    '',
    '╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌',
    ' mv hello.txt hi.txt',
    '╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌',
    '',
    ' Do you want to proceed?',
    ' ❯ 1. Yes',
    '   2. Yes, and always allow access to',
    '      /Users/me/code/projects/shop-app/packages/server/api-v',
    '      from this project',
    '   3. Yes, and switch to auto mode · auto mode handles these',
    '      prompts for you',
    '   4. No',
    '',
    ' Esc to cancel · Tab to amend'
].join('\n');

/** A question of Claude Code 2.1 with a description below each choice, from a real session. */
const CLAUDE_QUESTION = [
    '────────────────────────────────────────────────────────────────',
    ' ☐ Database',
    '',
    'Which database do you want to use for this project?',
    '',
    '❯ 1. PostgreSQL',
    '     A strong relational database. It has full SQL,',
    '     transactions, JSON columns and many extensions.',
    '  2. SQLite',
    '     A small database in one file. It needs no server and is',
    '     good for local apps.',
    '  3. MongoDB',
    '     A document database. It keeps flexible JSON-like records',
    '     and does not need a fixed schema.',
    '  4. Type something.',
    '────────────────────────────────────────────────────────────────',
    '  5. Chat about this',
    '',
    'Enter to select · ↑/↓ to navigate · Esc to cancel'
].join('\n');

const CODEX_APPROVAL = [
    'Would you like to run the following command?',
    '',
    '  $ npm test',
    '',
    '› 1. Yes, proceed (y)',
    "  2. Yes, and don't ask again for this command (a)",
    '  3. No, and tell Codex what to do differently (esc)',
    '',
    '  Press enter to confirm or esc to cancel'
].join('\n');

describe('agentDialogOf', () => {
    it('reads the permission prompt of Claude Code', () => {
        expect(agentDialogOf(CLAUDE_PERMISSION)).toEqual({
            question: 'Do you want to proceed?',
            selected: 1,
            choices: [
                { number: 1, label: 'Yes' },
                { number: 2, label: "Yes, and don't ask again for git status commands" },
                { number: 3, label: 'No, and tell Claude what to do differently' }
            ]
        });
    });

    it('reads the permission prompt of Claude Code 2.1', () => {
        expect(agentDialogOf(CLAUDE_PERMISSION_2_1)).toMatchObject({
            question: 'Do you want to proceed?',
            selected: 1,
            choices: [
                { number: 1, label: 'Yes' },
                { number: 2, label: 'Yes, and always allow access to /tmp/dlg from this project' },
                { number: 3, label: 'Yes, and switch to auto mode · auto mode handles these prompts for you' },
                { number: 4, label: 'No' }
            ]
        });
    });

    it('joins the lines of a wrapped label', () => {
        expect(agentDialogOf(CLAUDE_WRAPPED)?.choices).toEqual([
            { number: 1, label: 'Yes' },
            { number: 2, label: 'Yes, and always allow access to /Users/me/code/projects/shop-app/packages/server/api-v from this project' },
            { number: 3, label: 'Yes, and switch to auto mode · auto mode handles these prompts for you' },
            { number: 4, label: 'No' }
        ]);
    });

    it('keeps the descriptions out of the labels', () => {
        expect(agentDialogOf(CLAUDE_QUESTION)).toEqual({
            question: 'Which database do you want to use for this project?',
            selected: 1,
            choices: [
                { number: 1, label: 'PostgreSQL' },
                { number: 2, label: 'SQLite' },
                { number: 3, label: 'MongoDB' },
                { number: 4, label: 'Type something.' },
                { number: 5, label: 'Chat about this' }
            ]
        });
    });

    it('joins a wrapped label in a box', () => {
        const line = (text: string) => `│ ${text.padEnd(36)} │`;
        const screen = [
            `╭${'─'.repeat(38)}╮`,
            line('Do you want to proceed?'),
            line('❯ 1. Yes'),
            line('  2. Yes, and do not ask again for'),
            line('     these commands'),
            line('  3. No'),
            `╰${'─'.repeat(38)}╯`
        ].join('\n');
        expect(agentDialogOf(screen)?.choices[1]).toEqual({ number: 2, label: 'Yes, and do not ask again for these commands' });
    });

    it('reads choices without numbers next to the selected line', () => {
        expect(agentDialogOf(CLAUDE_TRUST)).toEqual({
            selected: 1,
            choices: [
                { number: 1, label: 'No, exit' },
                { number: 2, label: 'Yes, I trust this folder' }
            ]
        });
        expect(agentDialogOf(CLAUDE_TRUST.replace(' ❯ No, exit\n   Yes', '   No, exit\n ❯ Yes'))?.selected).toBe(2);
    });

    it('needs the Enter hint for choices without numbers', () => {
        expect(agentDialogOf('❯ Fix the bug\n  in the login form\n')).toBeUndefined();
        expect(agentDialogOf(CLAUDE_TRUST.replace('Enter to confirm', ''))).toBeUndefined();
    });

    it('reads the approval of Codex and removes the key hints', () => {
        expect(agentDialogOf(CODEX_APPROVAL)).toEqual({
            question: 'Would you like to run the following command?',
            selected: 1,
            choices: [
                { number: 1, label: 'Yes, proceed' },
                { number: 2, label: "Yes, and don't ask again for this command" },
                { number: 3, label: 'No, and tell Codex what to do differently' }
            ]
        });
    });

    it('finds the selected choice and keeps the descriptions out of the labels', () => {
        const screen = ['Which database?', '  1. Postgres', '     The usual choice', '❯ 2. SQLite', '     A file', 'Enter to select'].join('\n');
        expect(agentDialogOf(screen)).toMatchObject({
            selected: 2,
            choices: [
                { number: 1, label: 'Postgres' },
                { number: 2, label: 'SQLite' }
            ]
        });
    });

    it('ignores a numbered list of the agent without a selection mark', () => {
        expect(agentDialogOf('Next steps:\n1. Run the tests\n2. Push the branch\n\n> ')).toBeUndefined();
    });

    it('uses the last dialog on the screen', () => {
        const screen = `${CODEX_APPROVAL}\n${CLAUDE_PERMISSION}`;
        expect(agentDialogOf(screen)?.question).toBe('Do you want to proceed?');
    });

    it('ignores a dialog far above the bottom of the screen', () => {
        const screen = `${CLAUDE_PERMISSION}\n${Array.from({ length: 12 }, (_, index) => `line ${index}`).join('\n')}`;
        expect(agentDialogOf(screen)).toBeUndefined();
    });

    it('ignores screen text without spaces', () => {
        expect(agentDialogOf("❯1.Yes\n2.Yes,anddon'taskagainforgitstatuscommands\n3.No")).toBeUndefined();
    });

    it('needs the numbers in order', () => {
        expect(agentDialogOf('❯ 1. Yes\n3. No')).toBeUndefined();
    });
});

describe('arrowKeysTo', () => {
    it('moves down or up to the choice', () => {
        expect(arrowKeysTo({ selected: 1 }, 3)).toEqual([ARROW_DOWN, ARROW_DOWN]);
        expect(arrowKeysTo({ selected: 3 }, 2)).toEqual([ARROW_UP]);
        expect(arrowKeysTo({ selected: 2 }, 2)).toEqual([]);
    });
});

describe('choicesText', () => {
    it('lists the choices with their numbers', () => {
        expect(
            choicesText({
                choices: [
                    { number: 1, label: 'Yes' },
                    { number: 2, label: 'No' }
                ]
            })
        ).toBe('1. Yes, 2. No');
    });
});
