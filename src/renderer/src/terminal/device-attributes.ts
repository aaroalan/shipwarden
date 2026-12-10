/**
 * Answers the Device Attributes queries in terminal output.
 *
 * A program sends Primary Device Attributes (DA1, ESC [ c) to find out the type of the terminal. Some programs send
 * other queries first and then DA1, and wait for the DA1 answer. All terminals answer DA1, so the answer shows that
 * the earlier answers are complete. A program that gets no answer can wait for a long time. During that time, it does
 * not show the keys that the user types, and tab completion does not work.
 *
 * The WASM engine of ghostty-web 0.4 answers only the cursor position (ESC [ 6 n) and the status (ESC [ 5 n) queries.
 * Thus the terminal pool sends these answers. Do not use this class with a ghostty-web version that answers DA1 or
 * DA2, because the program then gets two answers.
 */

/** The DA1 answer of Ghostty: a VT220 (62) with ANSI colors (22). */
export const DA1_REPLY = '\x1b[?62;22c';
/** The DA2 answer of Ghostty: terminal type 1, firmware version 10, no ROM cartridge. */
export const DA2_REPLY = '\x1b[>1;10;0c';

/** DA1 is ESC [ c or ESC [ 0 c. DA2 is ESC [ > c or ESC [ > 0 c. */
const QUERY = /\x1b\[(>?)0?c/g;
/** The end of a chunk that can be the start of a query. The next chunk completes it. */
const PARTIAL_QUERY = /\x1b(?:\[>?0?)?$/;

export class DeviceAttributesResponder {
    /** The end of the last chunk, when it can be the start of a query. */
    private tail = '';

    /** Returns the answers to the queries in the chunk, in their order. Returns an empty string when there is no query. */
    answer(chunk: string): string {
        const data = this.tail + chunk;
        let replies = '';
        for (const match of data.matchAll(QUERY)) {
            replies += match[1] === '>' ? DA2_REPLY : DA1_REPLY;
        }
        this.tail = PARTIAL_QUERY.exec(data)?.[0] ?? '';
        return replies;
    }
}
