import { describe, expect, it } from 'vitest';
import { findFilePaths, worktreeRelativePath } from './file-paths';

const paths = (text: string) => findFilePaths(text).map(match => [match.path, match.line, match.column]);

describe('findFilePaths', () => {
    it('finds relative and absolute paths', () => {
        expect(paths('Edit src/main/app.ts and /Users/me/repo/README.md now')).toEqual([
            ['src/main/app.ts', undefined, undefined],
            ['/Users/me/repo/README.md', undefined, undefined]
        ]);
    });

    it('reads the line and the column', () => {
        expect(paths('See src/a.ts:12, src/b.ts:3:7 and docs/c.md#L40.')).toEqual([
            ['src/a.ts', 12, undefined],
            ['src/b.ts', 3, 7],
            ['docs/c.md', 40, undefined]
        ]);
    });

    it('gives the range of the match with the line suffix', () => {
        const [match] = findFilePaths('at (src/a.ts:12)');
        expect(match).toMatchObject({ start: 4, end: 15 });
    });

    it('finds a file name with an extension and paths in Claude Code tool rows', () => {
        expect(paths('⏺ Update(package.json)')).toEqual([['package.json', undefined, undefined]]);
        expect(paths('Read `./src/x.tsx`')).toEqual([['./src/x.tsx', undefined, undefined]]);
    });

    it('leaves out the period at the end of a sentence', () => {
        expect(paths('I changed src/app.ts.')).toEqual([['src/app.ts', undefined, undefined]]);
    });

    it('does not find words, numbers, URLs, or ellipses', () => {
        expect(paths('Hello world. Version 2 is ready...')).toEqual([]);
        expect(paths('Open https://github.com/a/b/blob/main/src/a.ts now')).toEqual([]);
        expect(paths('// a comment')).toEqual([]);
    });
});

describe('worktreeRelativePath', () => {
    const root = '/wt/repo';

    it('keeps a relative path and removes "./"', () => {
        expect(worktreeRelativePath('src/a.ts', root)).toBe('src/a.ts');
        expect(worktreeRelativePath('./src/a.ts', root)).toBe('src/a.ts');
    });

    it('makes an absolute path in the worktree relative', () => {
        expect(worktreeRelativePath('/wt/repo/src/a.ts', root)).toBe('src/a.ts');
        expect(worktreeRelativePath('/wt/repo/src/a.ts', `${root}/`)).toBe('src/a.ts');
    });

    it('starts a relative path from the folder of the program', () => {
        expect(worktreeRelativePath('a.ts', root, '/wt/repo/packages/web')).toBe('packages/web/a.ts');
        expect(worktreeRelativePath('../b.ts', root, '/wt/repo/packages/web')).toBe('packages/b.ts');
        expect(worktreeRelativePath('a.ts', root, '/somewhere/else')).toBe('a.ts');
    });

    it('refuses a path outside the worktree', () => {
        expect(worktreeRelativePath('/wt/repo2/a.ts', root)).toBeUndefined();
        expect(worktreeRelativePath('/etc/hosts', root)).toBeUndefined();
        expect(worktreeRelativePath('../a.ts', root)).toBeUndefined();
        expect(worktreeRelativePath('~/a.ts', root)).toBeUndefined();
        expect(worktreeRelativePath('/wt/repo', root)).toBeUndefined();
    });
});
