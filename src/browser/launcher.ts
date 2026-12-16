import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";

export interface BrowserOptions {
    /** Folder for the persistent Chromium profile (cookies, local storage): `BROWSER_PROFILE_DIR`. */
    profileDir: string;
    /** Phase 1 signs in by hand, so the window is shown by default. */
    headless?: boolean;
}

/** The part of Playwright's `chromium.launchPersistentContext` we use; tests pass a fake. */
export type LaunchPersistentContext = (
    userDataDir: string,
    options: { headless: boolean; viewport: null },
) => Promise<BrowserContext>;

const defaultLaunch: LaunchPersistentContext = (userDataDir, options) =>
    chromium.launchPersistentContext(userDataDir, options);

/**
 * Starts Chromium with a persistent profile, so Simplii sees the same "device" every run.
 * Creates the profile folder if missing (owner-only: it holds a live device identity).
 * Closing the returned context also closes the browser.
 *
 * Only one browser can use a profile folder at a time, and it must be a folder of its
 * own, never your everyday Chrome profile:
 * https://playwright.dev/docs/api/class-browsertype#browser-type-launch-persistent-context
 */
export async function launchBrowser(
    { profileDir, headless = false }: BrowserOptions,
    launch: LaunchPersistentContext = defaultLaunch,
): Promise<BrowserContext> {
    const dir = resolve(profileDir);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
        // viewport: null → pages follow the real window size, which suits a window a person uses.
        return await launch(dir, { headless, viewport: null });
    } catch (error) {
        throw new Error(
            `Could not start Chromium with the profile in ${dir}. ` +
                "If another browser window is using this profile, close it. " +
                "If Chromium is not installed, run: npx playwright install chromium",
            { cause: error },
        );
    }
}

/**
 * Launches the browser, runs `fn` with its first page, and always closes the browser
 * afterwards, even when `fn` throws. Returns what `fn` returns.
 */
export async function withBrowser<T>(
    options: BrowserOptions,
    fn: (page: Page, context: BrowserContext) => Promise<T>,
    launch: LaunchPersistentContext = defaultLaunch,
): Promise<T> {
    const context = await launchBrowser(options, launch);
    try {
        // A persistent context opens with one blank page; reuse it instead of opening a second window.
        const page = context.pages()[0] ?? (await context.newPage());
        return await fn(page, context);
    } finally {
        try {
            await context.close();
        } catch {
            // Already closed (e.g. the user closed the window). Never hide the error from `fn`.
        }
    }
}
