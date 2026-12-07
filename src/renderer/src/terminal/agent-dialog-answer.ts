import { ARROW_DOWN, type AgentDialog, type AgentDialogChoice, agentDialogOf, arrowKeysTo, choicesText } from '@shared/agent-dialog';
import { screenTextOf } from '../app/use-agent-actions';

const api = window.shipwarden;

/** How often the answer reads the screen while the selection moves. */
const POLL_MS = 60;
/** The longest time that one arrow key can take to move the selection. */
const MOVE_TIMEOUT_MS = 1500;

/** Returns the dialog that the agent shows now, or undefined. */
export async function readAgentDialog(sessionId: string): Promise<AgentDialog | undefined> {
    const screen = await screenTextOf(sessionId);
    return screen === undefined ? undefined : agentDialogOf(screen);
}

/** Waits until the selection of the dialog is on the choice `target`. Returns false when the time ends. */
async function waitForSelection(sessionId: string, target: number): Promise<boolean> {
    const deadline = Date.now() + MOVE_TIMEOUT_MS;
    while (Date.now() < deadline) {
        if ((await readAgentDialog(sessionId))?.selected === target) return true;
        await new Promise(resolve => setTimeout(resolve, POLL_MS));
    }
    return false;
}

/**
 * Selects the choice `number` in the dialog of the agent and presses Enter. The chat and the operation "agent.answer"
 * use this function. `label` is the label that the user saw. When the dialog changed, the answer stops with an error.
 * Each arrow key goes in alone, because an agent can read a chunk of keys as one key.
 */
export async function answerAgentDialog(sessionId: string, number: number, label?: string): Promise<AgentDialogChoice> {
    const dialog = await readAgentDialog(sessionId);
    if (!dialog) throw new Error('The agent does not show a question now. Open the terminal to see the agent.');
    const choice = dialog.choices.find(item => item.number === number);
    if (!choice) throw new Error(`The question has no choice ${number}. The choices are: ${choicesText(dialog)}.`);
    if (label !== undefined && choice.label !== label) {
        throw new Error(`The question changed. Choice ${number} is now "${choice.label}". Select the choice again.`);
    }
    let selected = dialog.selected;
    for (const key of arrowKeysTo(dialog, number)) {
        api.terminals.write(sessionId, key);
        selected += key === ARROW_DOWN ? 1 : -1;
        if (!(await waitForSelection(sessionId, selected))) {
            throw new Error('The selection of the agent did not move. Open the terminal and answer the agent there.');
        }
    }
    api.terminals.write(sessionId, '\r');
    return choice;
}
