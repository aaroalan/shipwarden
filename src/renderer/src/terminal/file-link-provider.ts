import type { ILink, ILinkProvider, Terminal } from 'ghostty-web';
import type { TerminalSession } from '@shared/terminal';
import { findFileLinks, isFileLinkClick, openFileLink } from '../file-links';

/**
 * Returns the text of a terminal row with one character for each cell, so an index in the text is a column.
 * An empty cell and the second cell of a wide character become a space.
 */
function rowText(terminal: Terminal, y: number): string | undefined {
    const line = terminal.buffer.active.getLine(y);
    if (!line) {
        return undefined;
    }
    let text = '';
    for (let x = 0; x < line.length; x++) {
        const code = line.getCell(x)?.getCodepoint() ?? 0;
        text += code < 32 ? ' ' : String.fromCodePoint(code);
    }
    return text;
}

/**
 * Makes the file paths in the output of a worktree terminal into links. A click opens the file in a file tab, at the
 * line of the path when the path has one. A path is a link only when the file exists in the worktree.
 * A session without a worktree gets no file links.
 */
export function fileLinkProvider(terminal: Terminal, session: () => TerminalSession): ILinkProvider {
    return {
        provideLinks: (y, callback) => {
            const { worktreePath, cwd } = session();
            const text = worktreePath ? rowText(terminal, y) : undefined;
            if (!worktreePath || !text?.trim()) {
                callback(undefined);
                return;
            }
            findFileLinks(text, worktreePath, cwd).then(
                links =>
                    callback(
                        links.length === 0
                            ? undefined
                            : links.map(
                                  (link): ILink => ({
                                      text: link.path,
                                      range: { start: { x: link.start, y }, end: { x: link.end - 1, y } },
                                      activate: event => {
                                          if (isFileLinkClick(event, terminal.hasSelection())) {
                                              event.preventDefault();
                                              openFileLink(worktreePath, link);
                                          }
                                      }
                                  })
                              )
                    ),
                () => callback(undefined)
            );
        }
    };
}
