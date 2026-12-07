/**
 * Reads the dialog of an agent from the text of its screen, for example the permission prompt of Claude Code:
 *
 *     Do you want to proceed?
 *     ❯ 1. Yes
 *       2. Yes, and don't ask again for git status commands
 *       3. No, and tell Claude what to do differently (esc)
 *
 * The chat shows the choices as a list, and an answer moves the selection with the arrow keys and presses Enter. Claude
 * Code and Codex both select with the arrow keys.
 *
 * The functions of this module use no Electron API.
 */

/** One choice of a dialog. `number` is the number on the screen, and 1 is the first choice. */
export interface AgentDialogChoice {
    number: number;
    label: string;
}

export interface AgentDialog {
    /** The question above the choices, for example "Do you want to proceed?". */
    question?: string;
    choices: AgentDialogChoice[];
    /** The number of the selected choice. */
    selected: number;
}

/** The arrow keys of a terminal. */
export const ARROW_UP = '\x1b[A';
export const ARROW_DOWN = '\x1b[B';

/** The marks that show the selected choice: "❯" in Claude Code, "›" in Codex. */
const OPTION_PATTERN = /^([❯›>])?\s*(\d{1,2})\.\s*(\S.*)$/u;
/** A selected line without a number: the mark, its space, and the text. */
const SELECTED_LINE_PATTERN = /^(\s*[❯›])(\s+)(\D.*)$/u;
/** The hint of a dialog that selects with Enter. A dialog without numbers needs it. */
const CONFIRM_HINT_PATTERN = /enter to (?:confirm|select)/i;
/** The borders of a box around a dialog. */
const BORDER_PATTERN = /^[│┃|]\s?|\s?[│┃|]$/gu;
/** A key hint at the end of a choice, for example "(esc)" or "(y)". */
const KEY_HINT_PATTERN = /\s*\((?:esc|[a-z])\)$/i;
/** The dialog is at the bottom of the screen. Only this number of text lines can follow the last choice. */
const MAX_LINES_AFTER = 8;
/** The question is at most this number of lines above the first choice. */
const MAX_QUESTION_DISTANCE = 4;
/**
 * The screen text can lack its spaces (see `showsAgentDialog`). A label of this length without a space is such text,
 * and the chat does not show it.
 */
const LONG_WORD = 20;
/**
 * The agent wraps a long label at a space. A line is full, and the next line continues it, when the next word does not
 * fit in the rest of the line. This number of columns at the end of the line can stay empty for a right margin.
 */
const WRAP_MARGIN = 2;

/** One line of the screen without the borders of a box. */
interface Row {
    /** The text with its indent. */
    raw: string;
    /** The text without its indent. */
    text: string;
    /** The column after the last character of the text. */
    end: number;
    /** The last column that the text can use. */
    limit: number;
}

interface Block {
    choices: AgentDialogChoice[];
    selected?: number;
    /** The line of the first choice. */
    start: number;
    /** The line of the last choice. */
    end: number;
}

/**
 * Returns the dialog at the bottom of the screen text, or undefined when the screen shows no dialog. A dialog has two
 * or more choices, and one choice has the selection mark. Most dialogs number their choices 1, 2, 3, and so on. A
 * numbered list in the answer of the agent has no selection mark, so it is not a dialog. Some dialogs, for example the
 * folder trust question of Claude Code, have no numbers. Then the choices are the lines next to the selected line, and
 * the dialog must show a hint such as "Enter to confirm".
 */
export function agentDialogOf(screen: string): AgentDialog | undefined {
    const rows = rowsOf(screen);
    const raw = rows.map(row => row.raw);
    const lines = rows.map(row => row.text);
    const block = numberedBlock(rows) ?? unnumberedBlock(raw);
    if (!block || block.selected === undefined) return undefined;
    if (lines.slice(block.end + 1).filter(Boolean).length > MAX_LINES_AFTER) return undefined;
    if (block.choices.some(choice => !choice.label.includes(' ') && choice.label.length >= LONG_WORD)) return undefined;
    const question = lines
        .slice(Math.max(0, block.start - MAX_QUESTION_DISTANCE), block.start)
        .reverse()
        .find(line => line.endsWith('?'));
    return { ...(question ? { question } : {}), choices: block.choices, selected: block.selected };
}

function choiceOf(number: number, label: string): AgentDialogChoice {
    return { number, label: label.replace(KEY_HINT_PATTERN, '').trim() };
}

/**
 * Splits the screen into rows. The widest line gives the width of the screen. A line in a box can use the columns up to
 * the right border and its padding.
 */
function rowsOf(screen: string): Row[] {
    const lines = screen.split('\n').map(line => line.trimEnd());
    const width = Math.max(0, ...lines.map(line => line.length));
    return lines.map(line => {
        const boxed = /[│┃|]$/u.test(line);
        const raw = line.replace(BORDER_PATTERN, '').trimEnd();
        return {
            raw,
            text: raw.trim(),
            end: boxed ? line.slice(0, -1).trimEnd().length : line.length,
            limit: boxed ? line.length - 2 : width
        };
    });
}

/** True when the agent wrapped the text of the row, because the first word of the next row did not fit. */
function isWrapped(row: Row, next: Row): boolean {
    const word = next.text.split(' ')[0];
    return row.end + 1 + word.length > row.limit - WRAP_MARGIN;
}

/** The number of spaces before the text. */
function indentOf(raw: string): number {
    return raw.length - raw.trimStart().length;
}

/**
 * Returns the last block of numbered choices with a selection mark. A long label continues on the next lines, with the
 * indent of its text. A description below a label has the same indent, but the line of the label is not full.
 */
function numberedBlock(rows: readonly Row[]): Block | undefined {
    let current: Block | undefined;
    let last: Block | undefined;
    for (let index = 0; index < rows.length; index++) {
        const row = rows[index];
        const match = OPTION_PATTERN.exec(row.text);
        if (!match) continue;
        const number = Number(match[2]);
        const column = indentOf(row.raw) + row.text.length - match[3].length;
        let label = match[3];
        let end = index;
        while (end + 1 < rows.length) {
            const next = rows[end + 1];
            if (!next.text || OPTION_PATTERN.test(next.text) || indentOf(next.raw) !== column || !isWrapped(rows[end], next)) break;
            label = `${label} ${next.text}`;
            end++;
        }
        const choice = choiceOf(number, label);
        if (number === 1) {
            current = { choices: [choice], start: index, end };
        } else if (current && number === current.choices.length + 1) {
            current.choices.push(choice);
            current.end = end;
        } else {
            current = undefined;
            continue;
        }
        if (match[1]) current.selected = number;
        if (current.choices.length >= 2 && current.selected !== undefined) last = { ...current, choices: [...current.choices] };
        index = end;
    }
    return last;
}

/**
 * Returns the choices without numbers around the last selected line: the lines next to it with the same indent as its
 * text. `raw` has the lines with their indent.
 */
function unnumberedBlock(raw: readonly string[]): Block | undefined {
    if (!raw.some(line => CONFIRM_HINT_PATTERN.test(line))) return undefined;
    let at = -1;
    let match: RegExpExecArray | null = null;
    for (let index = raw.length - 1; index >= 0 && !match; index--) {
        match = SELECTED_LINE_PATTERN.exec(raw[index]);
        at = index;
    }
    if (!match) return undefined;
    const sibling = new RegExp(`^ {${match[1].length + match[2].length}}(\\S.*)$`, 'u');
    const labelAt = (index: number) => (index === at ? match[3] : sibling.exec(raw[index] ?? '')?.[1]);
    let start = at;
    while (labelAt(start - 1) !== undefined) start--;
    let end = at;
    while (labelAt(end + 1) !== undefined) end++;
    if (end === start) return undefined;
    const choices = raw.slice(start, end + 1).map((_, offset) => choiceOf(offset + 1, labelAt(start + offset) ?? ''));
    return { choices, selected: at - start + 1, start, end };
}

/** Returns the arrow keys that move the selection of the dialog from the selected choice to the choice `target`. */
export function arrowKeysTo(dialog: Pick<AgentDialog, 'selected'>, target: number): string[] {
    const steps = target - dialog.selected;
    return Array.from({ length: Math.abs(steps) }, () => (steps > 0 ? ARROW_DOWN : ARROW_UP));
}

/** Returns the text of the choices for an error or a result, for example "1. Yes, 2. No". */
export function choicesText(dialog: Pick<AgentDialog, 'choices'>): string {
    return dialog.choices.map(choice => `${choice.number}. ${choice.label}`).join(', ');
}
