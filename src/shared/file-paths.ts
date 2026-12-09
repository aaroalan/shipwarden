/**
 * Finds file paths in agent output, for example "src/main/app.ts", "./README.md:12" or "/Users/me/repo/a.ts:4:2".
 * The terminal and the chat use these functions to open a file when the user clicks its path.
 */

/** A file path in a line of text. */
export interface FilePathMatch {
    /** The index of the first character of the match, the line suffix included. */
    start: number;
    /** The index after the last character of the match. */
    end: number;
    /** The path as the text shows it, without the line suffix. */
    path: string;
    /** The line from a suffix such as ":12" or "#L12". */
    line?: number;
    /** The column from a suffix such as ":12:5". */
    column?: number;
}

/**
 * A path, then an optional line suffix: ":12", ":12:5", or "#L12".
 * The path cannot come after a word character, a path character, or ":". Thus a path in a URL does not match.
 * The path cannot end with ".", so the period at the end of a sentence stays out of the match.
 */
const PATH_PATTERN = /(?<![\w./\-@+~:])([\w./\-@+~]*[\w\-@+~])(?:(?::|#L)(\d+)(?::(\d+))?)?/g;

/** A file name with an extension, for example "app.ts" or ".env.local". */
const HAS_EXTENSION = /(^|\/)[^/]*\.[A-Za-z0-9]+$/;

/**
 * Returns the parts of the text that can be file paths.
 * A match has a "/" or a file extension. The caller must check that the file exists.
 */
export function findFilePaths(text: string): FilePathMatch[] {
    const matches: FilePathMatch[] = [];
    for (const match of text.matchAll(PATH_PATTERN)) {
        const path = match[1];
        if (!path.includes('/') && !HAS_EXTENSION.test(path)) {
            continue;
        }
        // "//" is a comment or a URL. "..." is an ellipsis.
        if (path.includes('//') || /^\.+$/.test(path)) {
            continue;
        }
        const start = match.index ?? 0;
        matches.push({
            start,
            end: start + match[0].length,
            path,
            line: match[2] ? Number(match[2]) : undefined,
            column: match[3] ? Number(match[3]) : undefined
        });
    }
    return matches;
}

/** Removes "." and ".." parts from a path with "/" separators. Returns undefined when ".." goes above the start. */
function normalizeParts(parts: string[]): string[] | undefined {
    const out: string[] = [];
    for (const part of parts) {
        if (part === '' || part === '.') {
            continue;
        }
        if (part === '..') {
            if (out.length === 0) {
                return undefined;
            }
            out.pop();
            continue;
        }
        out.push(part);
    }
    return out;
}

/**
 * Returns the path of the file relative to the worktree, or undefined when the file is not in the worktree.
 * - An absolute path must start with the worktree path.
 * - A relative path starts from `cwd`, the folder of the program that wrote it. `cwd` must be in the worktree.
 *   Without `cwd`, a relative path starts from the worktree.
 * - A path that starts with "~" is not in the worktree.
 */
export function worktreeRelativePath(path: string, worktree: string, cwd?: string): string | undefined {
    if (path.startsWith('~')) {
        return undefined;
    }
    const root = worktree.replace(/\/+$/, '');
    let parts: string[];
    if (path.startsWith('/')) {
        if (!path.startsWith(`${root}/`)) {
            return undefined;
        }
        parts = path.slice(root.length + 1).split('/');
    } else {
        const base = cwd?.replace(/\/+$/, '');
        const prefix = base && base !== root && base.startsWith(`${root}/`) ? base.slice(root.length + 1).split('/') : [];
        parts = [...prefix, ...path.split('/')];
    }
    const normalized = normalizeParts(parts);
    return normalized && normalized.length > 0 ? normalized.join('/') : undefined;
}
