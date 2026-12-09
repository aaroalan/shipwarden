import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { TerminalSession } from '@shared/terminal';
import { type FileLink, findFileLinks, isFileLinkClick, openFileLink } from '../file-links';

/** The name of the CSS highlight of the file path under the pointer. styles.css gives its style with ::highlight(). */
const HOVER = 'file-link';

/** A file path under the pointer: the link and the range of its text. */
interface HoveredLink {
    link: FileLink;
    range: Range;
}

/** True when the point is on the text of the range. The caret of a point after the end of a line is at the end of the line. */
function rangeContains(range: Range, x: number, y: number): boolean {
    return [...range.getClientRects()].some(rect => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);
}

/** Returns the file path under the pointer, or undefined. A path in a link does not count. */
async function linkAt(x: number, y: number, session: TerminalSession): Promise<HoveredLink | undefined> {
    const worktree = session.worktreePath;
    const caret = document.caretPositionFromPoint(x, y);
    const node = caret?.offsetNode;
    if (!worktree || !caret || !(node instanceof Text) || node.parentElement?.closest('a')) {
        return undefined;
    }
    const offset = caret.offset;
    const links = await findFileLinks(node.data, worktree, session.cwd);
    const link = links.find(item => offset >= item.start && offset <= item.end);
    if (!link || !node.isConnected) {
        return undefined;
    }
    const range = document.createRange();
    range.setStart(node, link.start);
    range.setEnd(node, link.end);
    return rangeContains(range, x, y) ? { link, range } : undefined;
}

/** Underlines the range of the path under the pointer. No range removes the underline. */
function paint(range: Range | undefined): void {
    if (typeof CSS === 'undefined' || !CSS.highlights) return;
    if (range) {
        CSS.highlights.set(HOVER, new Highlight(range));
    } else {
        CSS.highlights.delete(HOVER);
    }
}

/**
 * Makes the file paths in the messages of the chat into links, as in the terminal. The path under the pointer gets an
 * underline and the pointer cursor. A click opens the file in a file tab. The file must be in the worktree.
 * Returns the event handlers for the message list, and true while the pointer is on a path.
 */
export function useChatFileLinks(session: TerminalSession) {
    const [hovered, setHovered] = useState<HoveredLink>();
    /** The number of the last pointer move. A check that ends after a newer move does not change the state. */
    const moveNumber = useRef(0);

    useEffect(() => {
        paint(hovered?.range);
    }, [hovered]);
    useEffect(() => () => paint(undefined), []);

    const onMouseMove = (event: MouseEvent) => {
        const number = ++moveNumber.current;
        const { clientX, clientY } = event;
        if (hovered && rangeContains(hovered.range, clientX, clientY)) {
            return;
        }
        void linkAt(clientX, clientY, session).then(next => {
            if (number === moveNumber.current) setHovered(next);
        });
    };

    const onMouseLeave = () => {
        moveNumber.current++;
        setHovered(undefined);
    };

    const onClick = (event: MouseEvent) => {
        if (!isFileLinkClick(event, !(window.getSelection()?.isCollapsed ?? true)) || !session.worktreePath) return;
        const worktree = session.worktreePath;
        if (hovered && rangeContains(hovered.range, event.clientX, event.clientY)) {
            openFileLink(worktree, hovered.link);
            return;
        }
        void linkAt(event.clientX, event.clientY, session).then(found => {
            if (found) openFileLink(worktree, found.link);
        });
    };

    return { onMouseMove, onMouseLeave, onClick, hovering: hovered !== undefined };
}
