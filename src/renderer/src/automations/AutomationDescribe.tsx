import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Sparkles } from 'lucide-react';
import type { AutomationDraftResult } from '@shared/automation-draft';
import { Button, Card, CardBody, CardFooter, CardHeader } from '../components/ui';
import { errorText } from '../util';

const api = window.shipwarden.automations;

interface Props {
    /** The description. The view keeps it, so it stays when the user goes back from the editor. */
    text: string;
    onText(text: string): void;
    /** Gets the automation of the agent. The view opens it in the editor. ShipWarden did not save it. */
    onDrafted(result: AutomationDraftResult): void;
    onClose(): void;
}

/**
 * "Describe it…" of the "New automation" menu: the user describes the automation in natural language, and an agent
 * writes it. The card stays in the view. The result opens in the editor, so the user reads it before the save.
 * `shipwarden automation create` and the MCP tool automation_create use the same agent.
 */
export function AutomationDescribe({ text, onText, onDrafted, onClose }: Props) {
    const [running, setRunning] = useState(false);
    const [error, setError] = useState<string>();
    const draftId = useRef(`draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    const cancelled = useRef(false);
    const runningRef = useRef(false);

    // The agent stops when the card closes, for example when the user opens another view.
    useEffect(
        () => () => {
            if (runningRef.current) void api.cancelDraft(draftId.current);
        },
        []
    );

    const write = async () => {
        if (running || !text.trim()) return;
        setError(undefined);
        cancelled.current = false;
        runningRef.current = true;
        setRunning(true);
        try {
            const result = await api.draft(draftId.current, text.trim());
            if (!cancelled.current) onDrafted(result);
        } catch (err) {
            if (!cancelled.current) setError(errorText(err));
        } finally {
            runningRef.current = false;
            setRunning(false);
        }
    };

    const cancel = () => {
        if (!running) return onClose();
        cancelled.current = true;
        void api.cancelDraft(draftId.current);
    };

    return (
        <Card as="section" className="automation-describe">
            <CardHeader
                icon={<Sparkles size={14} />}
                title="Describe the automation"
                description="An agent writes the automation. You read it in the editor before you save it."
            />
            <CardBody>
                <textarea
                    className="input textarea automation-describe-text"
                    aria-label="Description of the automation"
                    rows={4}
                    autoFocus
                    value={text}
                    disabled={running}
                    placeholder="For example: When CI fails on an eng-* branch, send the failed checks to the agent of the worktree. At most 2 tries for each pull request."
                    onChange={event => onText(event.target.value)}
                    onKeyDown={event => {
                        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                            event.preventDefault();
                            void write();
                        }
                        if (event.key === 'Escape') {
                            event.preventDefault();
                            cancel();
                        }
                    }}
                />
                {error && <div className="form-error">{error}</div>}
            </CardBody>
            <CardFooter>
                {running && (
                    <span className="automation-describe-status" role="status">
                        <LoaderCircle size={13} className="spin" /> Agent is writing the automation…
                    </span>
                )}
                <Button variant="ghost" onClick={cancel}>
                    Cancel
                </Button>
                <Button variant="primary" disabled={running || !text.trim()} onClick={() => void write()}>
                    Write automation
                </Button>
            </CardFooter>
        </Card>
    );
}
