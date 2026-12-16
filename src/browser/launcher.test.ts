import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { launchBrowser, withBrowser, type LaunchPersistentContext } from "./launcher.js";

/** A stand-in for a Playwright BrowserContext with one blank page. */
function fakeContext(options: { closeFails?: boolean } = {}) {
    const page = { kind: "page" } as unknown as Page;
    const context = {
        pages: vi.fn(() => [page]),
        newPage: vi.fn(),
        close: vi.fn(async () => {
            if (options.closeFails) throw new Error("already closed");
        }),
    };
    return { page, context, asContext: context as unknown as BrowserContext };
}

describe("launchBrowser / withBrowser (fake browser)", () => {
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "browser-"));
    });

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
    });

    it("creates a missing profile folder and launches headed with the real window size", async () => {
        const profileDir = join(dir, "nested", "profile");
        const { asContext } = fakeContext();
        const launch = vi.fn<LaunchPersistentContext>(async () => asContext);

        await launchBrowser({ profileDir }, launch);

        expect(statSync(profileDir).isDirectory()).toBe(true);
        expect(launch).toHaveBeenCalledWith(resolve(profileDir), { headless: false, viewport: null });
    });

    it("passes headless through when asked", async () => {
        const { asContext } = fakeContext();
        const launch = vi.fn<LaunchPersistentContext>(async () => asContext);
        await launchBrowser({ profileDir: dir, headless: true }, launch);
        expect(launch).toHaveBeenCalledWith(resolve(dir), { headless: true, viewport: null });
    });

    it("explains a failed launch and keeps the original error as the cause", async () => {
        const original = new Error("ProcessSingleton: profile in use");
        const launch: LaunchPersistentContext = async () => {
            throw original;
        };
        const attempt = launchBrowser({ profileDir: dir }, launch);
        await expect(attempt).rejects.toThrow(/another browser window is using this profile/);
        await expect(attempt).rejects.toHaveProperty("cause", original);
    });

    it("runs fn with the existing first page and closes the browser", async () => {
        const { page, context, asContext } = fakeContext();
        const result = await withBrowser({ profileDir: dir }, async (p) => (p === page ? "same page" : "other"), async () => asContext);
        expect(result).toBe("same page");
        expect(context.newPage).not.toHaveBeenCalled();
        expect(context.close).toHaveBeenCalledOnce();
    });

    it("closes the browser when fn throws, and rethrows fn's error", async () => {
        const { context, asContext } = fakeContext();
        const attempt = withBrowser(
            { profileDir: dir },
            async () => {
                throw new Error("sign-in timed out");
            },
            async () => asContext,
        );
        await expect(attempt).rejects.toThrow("sign-in timed out");
        expect(context.close).toHaveBeenCalledOnce();
    });

    it("does not let a failing close hide fn's error", async () => {
        const { asContext } = fakeContext({ closeFails: true });
        const attempt = withBrowser(
            { profileDir: dir },
            async () => {
                throw new Error("real problem");
            },
            async () => asContext,
        );
        await expect(attempt).rejects.toThrow("real problem");
    });
});

// Real Chromium. Skipped where it isn't installed (e.g. CI); run `npx playwright install chromium` to enable.
const chromiumInstalled = existsSync(chromium.executablePath());

describe.skipIf(!chromiumInstalled)("withBrowser (real Chromium, headless)", () => {
    let profileDir: string;

    beforeEach(() => {
        profileDir = mkdtempSync(join(tmpdir(), "profile-"));
    });

    afterEach(() => {
        rmSync(profileDir, { recursive: true, force: true });
    });

    it("keeps cookies in the profile between launches", { timeout: 60_000 }, async () => {
        const cookie = {
            name: "device",
            value: "known",
            domain: "example.com",
            path: "/",
            expires: Math.floor(Date.now() / 1000) + 3600,
        };

        await withBrowser({ profileDir, headless: true }, async (_page, context) => {
            await context.addCookies([cookie]);
        });

        const names = await withBrowser({ profileDir, headless: true }, async (_page, context) =>
            (await context.cookies("https://example.com")).map((c) => c.name),
        );
        expect(names).toContain("device");
    });
});
