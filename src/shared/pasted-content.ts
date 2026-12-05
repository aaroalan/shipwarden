/**
 * The tags that Claude Code puts around pasted text in a prompt, for example `<pasted_content id="a7ec">` and
 * `</pasted_content id="a7ec">`.
 */
const PASTED_CONTENT_TAG = /<\/?pasted_content(?:\s+id="[^"]*")?\s*>/g;

/**
 * Claude Code adds a backslash to a pasted-content tag that the user typed, for example `<\pasted_content id="cd8b">`.
 * The backslash makes the tag different from a real tag.
 */
const ESCAPED_TAG = /<\\(\/?pasted_content)/g;

/**
 * Returns the prompt as the user wrote it. The function removes the pasted-content tags and keeps the pasted text.
 * It also removes the backslash from a pasted-content tag that the user typed.
 */
export function unwrapPastedContent(text: string): string {
    if (!text.includes('pasted_content')) return text;
    return text.replace(PASTED_CONTENT_TAG, '').replace(ESCAPED_TAG, '<$1');
}
