import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserWindow, dialog, shell } from 'electron';

/** The longest time to load the page of the plan, in milliseconds. */
const LOAD_TIMEOUT_MS = 30_000;

/**
 * Shows a save dialog. Then prints the HTML page of a plan to a PDF file and shows the file in Finder. Returns the
 * path of the file, or undefined when the user cancels.
 */
export async function exportPlanPdf(parent: BrowserWindow | undefined, html: string, fileName: string): Promise<string | undefined> {
    const options: Electron.SaveDialogOptions = {
        title: 'Export the Plan as a PDF',
        buttonLabel: 'Export',
        defaultPath: fileName,
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
    };
    const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return undefined;
    const pdf = await printHtml(html);
    await writeFile(result.filePath, pdf);
    shell.showItemInFolder(result.filePath);
    return result.filePath;
}

/**
 * Prints an HTML page to a PDF in a hidden window. The page comes from a temporary file, because a long plan is too
 * large for a data URL. The window runs no script and cannot go to a different page.
 */
async function printHtml(html: string): Promise<Buffer> {
    const folder = await mkdtemp(join(tmpdir(), 'shipwarden-plan-'));
    const file = join(folder, 'plan.html');
    const window = new BrowserWindow({
        show: false,
        width: 900,
        height: 1200,
        webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false }
    });
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    try {
        await writeFile(file, html, 'utf8');
        await withTimeout(window.loadFile(file), LOAD_TIMEOUT_MS, 'The plan page did not load in time.');
        return await window.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true });
    } finally {
        window.destroy();
        await rm(folder, { recursive: true, force: true });
    }
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
