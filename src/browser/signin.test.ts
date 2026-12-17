import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { withBrowser } from "./launcher.js";
import {
    classifyResponse,
    SESSION_TOKEN_KEY,
    SIGN_ON_URL,
    SignInCancelledError,
    SignInRefusedError,
    SignInTimeoutError,
    waitForManualSignIn,
    type ResponseFacts,
} from "./signin.js";

const ORIGIN = "https://online.simplii.com";

function facts(path: string, status: number, extra: Partial<ResponseFacts> = {}): ResponseFacts {
    return { method: "GET", url: `${ORIGIN}${path}`, status, hasAuthToken: false, ...extra };
}

describe("classifyResponse", () => {
    it("treats a successful POST /sessions as signed in", () => {
        expect(classifyResponse(facts("/ebm-anp/api/v1/json/sessions", 200, { method: "POST" }), ORIGIN)).toBe(
            "signed-in",
        );
    });

    it("treats a 401 POST /sessions that hands out a token as a code request", () => {
        const f = facts("/ebm-anp/api/v1/json/sessions", 401, { method: "POST", hasAuthToken: true });
        expect(classifyResponse(f, ORIGIN)).toBe("otvc");
    });

    it("ignores a 401 POST /sessions without a token (e.g. a wrong password)", () => {
        expect(classifyResponse(facts("/ebm-anp/api/v1/json/sessions", 401, { method: "POST" }), ORIGIN)).toBeNull();
    });

    it("treats a 403 POST /sessions as a refused sign-in", () => {
        expect(classifyResponse(facts("/ebm-anp/api/v1/json/sessions", 403, { method: "POST" }), ORIGIN)).toBe(
            "refused",
        );
    });

    it("ignores GET /sessions (the session check, not a sign-in)", () => {
        expect(classifyResponse(facts("/ebm-anp/api/v1/json/sessions", 401), ORIGIN)).toBeNull();
    });

    it("treats the code-channel and code-check calls as a code request", () => {
        expect(classifyResponse(facts("/ebm-anp/api/v2/json/otvcchannel", 200, { method: "POST" }), ORIGIN)).toBe("otvc");
        expect(classifyResponse(facts("/ebm-anp/api/v1/json/validateOtvc", 400, { method: "POST" }), ORIGIN)).toBe("otvc");
    });

    it("treats an accepted code as signed in", () => {
        expect(classifyResponse(facts("/ebm-anp/api/v1/json/validateOtvc", 200, { method: "POST" }), ORIGIN)).toBe(
            "signed-in",
        );
    });

    it("treats a successful account API call as signed in, but not a failed one", () => {
        expect(classifyResponse(facts("/ebm-ai/api/v2/json/accounts", 200), ORIGIN)).toBe("signed-in");
        expect(classifyResponse(facts("/ebm-ai/api/v2/json/accounts", 401), ORIGIN)).toBeNull();
    });

    it("ignores other origins and unparsable URLs", () => {
        const other = { ...facts("/ebm-ai/api/v2/json/accounts", 200), url: "https://evil.example/ebm-ai/api/x" };
        expect(classifyResponse(other, ORIGIN)).toBeNull();
        expect(classifyResponse({ ...other, url: "not a url" }, ORIGIN)).toBeNull();
    });

    it("watches the real Simplii origin by default", () => {
        expect(new URL(SIGN_ON_URL).origin).toBe(ORIGIN);
    });
});

/** A stand-in for a Playwright Page: emits fake responses; `goto` and `waitForFunction` are mocks. */
function fakePage() {
    const events = new EventEmitter();
    let closed = false;
    const page = {
        on: (event: string, fn: (...args: unknown[]) => void) => events.on(event, fn),
        off: (event: string, fn: (...args: unknown[]) => void) => events.off(event, fn),
        goto: vi.fn(async () => null),
        waitForFunction: vi.fn(async () => undefined),
        isClosed: () => closed,
    };
    return {
        page,
        asPage: page as unknown as Page,
        respond(f: ResponseFacts, headers: Record<string, string> = {}) {
            events.emit("response", {
                url: () => f.url,
                status: () => f.status,
                request: () => ({ method: () => f.method }),
                headers: () => (f.hasAuthToken ? { "x-auth-token": "secret-value", ...headers } : headers),
            });
        },
        close() {
            closed = true;
            events.emit("close");
        },
        listenerCount: () => events.listenerCount("response") + events.listenerCount("close"),
    };
}

/** Lets the code under test run up to its next await. */
const tick = () => new Promise((resolve) => setImmediate(resolve));

describe("waitForManualSignIn (fake page)", () => {
    it("opens the sign-on page and resolves once signed in without a code", async () => {
        const fake = fakePage();
        let clock = 1_000;
        const waiting = waitForManualSignIn(fake.asPage, { now: () => clock });
        await tick();

        clock = 31_000;
        fake.respond(facts("/ebm-anp/api/v1/json/sessions", 200, { method: "POST" }));

        await expect(waiting).resolves.toEqual({ otvcRequested: false, durationMs: 30_000 });
        expect(fake.page.goto).toHaveBeenCalledWith(SIGN_ON_URL);
        expect(fake.page.waitForFunction).toHaveBeenCalledWith(expect.any(Function), SESSION_TOKEN_KEY, {
            timeout: expect.any(Number),
        });
        expect(fake.listenerCount()).toBe(0);
    });

    it("reports when Simplii asked for a verification code", async () => {
        const fake = fakePage();
        const waiting = waitForManualSignIn(fake.asPage);
        await tick();

        fake.respond(facts("/ebm-anp/api/v1/json/sessions", 401, { method: "POST", hasAuthToken: true }));
        fake.respond(facts("/ebm-anp/api/v2/json/otvcchannel", 200, { method: "POST" }));
        fake.respond(facts("/ebm-anp/api/v1/json/validateOtvc", 200, { method: "POST" }));

        await expect(waiting).resolves.toMatchObject({ otvcRequested: true });
    });

    it("keeps waiting after a wrong password", async () => {
        const fake = fakePage();
        let done = false;
        const waiting = waitForManualSignIn(fake.asPage).then((r) => {
            done = true;
            return r;
        });
        await tick();

        fake.respond(facts("/ebm-anp/api/v1/json/sessions", 401, { method: "POST" }));
        await tick();
        expect(done).toBe(false);

        fake.respond(facts("/ebm-ai/api/v2/json/accounts", 200));
        await expect(waiting).resolves.toMatchObject({ otvcRequested: false });
    });

    it("stops at once when Simplii refuses the sign-in (403)", async () => {
        const fake = fakePage();
        const waiting = waitForManualSignIn(fake.asPage);
        await tick();
        fake.respond(facts("/ebm-anp/api/v1/json/sessions", 403, { method: "POST" }));

        const error = await waiting.catch((e: unknown) => e);
        expect(error).toBeInstanceOf(SignInRefusedError);
        expect((error as Error).message).toMatch(/Simplii refused the sign-in \(HTTP 403\)/);
        expect(fake.page.waitForFunction).not.toHaveBeenCalled();
        expect(fake.listenerCount()).toBe(0);
    });

    it("times out with a clear error if sign-in is never finished", async () => {
        const fake = fakePage();
        const waiting = waitForManualSignIn(fake.asPage, { timeoutMs: 20 });
        await tick();
        fake.respond(facts("/ebm-anp/api/v2/json/otvcchannel", 200, { method: "POST" }));

        const error = await waiting.catch((e: unknown) => e);
        expect(error).toBeInstanceOf(SignInTimeoutError);
        expect(error).toMatchObject({ otvcRequested: true, timeoutMs: 20 });
        expect(fake.listenerCount()).toBe(0);
    });

    it("says the default 10-minute timeout in minutes", () => {
        expect(new SignInTimeoutError(600_000, false).message).toBe("Sign-in was not finished within 10 minutes.");
    });

    it("stops waiting when the window is closed", async () => {
        const fake = fakePage();
        const waiting = waitForManualSignIn(fake.asPage);
        await tick();
        fake.close();

        await expect(waiting).rejects.toBeInstanceOf(SignInCancelledError);
        expect(fake.listenerCount()).toBe(0);
    });

    it("explains a failure to open the sign-on page", async () => {
        const fake = fakePage();
        fake.page.goto.mockRejectedValueOnce(new Error("net::ERR_NAME_NOT_RESOLVED"));

        await expect(waitForManualSignIn(fake.asPage)).rejects.toThrow(/Could not open Simplii's sign-on page/);
        expect(fake.listenerCount()).toBe(0);
    });

    it("fails clearly if the token never appears after a successful sign-in", async () => {
        const fake = fakePage();
        fake.page.waitForFunction.mockRejectedValueOnce(new Error("Timeout 15000ms exceeded"));
        const waiting = waitForManualSignIn(fake.asPage);
        await tick();
        fake.respond(facts("/ebm-ai/api/v2/json/accounts", 200));

        await expect(waiting).rejects.toThrow(/no session token appeared/);
    });

    it("never puts the token value in an error", async () => {
        const fake = fakePage();
        const waiting = waitForManualSignIn(fake.asPage, { timeoutMs: 20 });
        await tick();
        fake.respond(facts("/ebm-anp/api/v1/json/sessions", 401, { method: "POST", hasAuthToken: true }));

        const error = (await waiting.catch((e: unknown) => e)) as Error;
        expect(JSON.stringify({ ...error, message: error.message })).not.toContain("secret-value");
    });
});

/**
 * A local stand-in for Simplii's sign-in traffic. The page plays out a sign-in that needs
 * a code: POST /sessions → 401 with a token, choose a channel, submit the code, store the
 * token in sessionStorage, load the accounts.
 */
const FAKE_SIMPLII_PAGE = `<!doctype html><title>Sign on</title><script>
const post = (path) => fetch(path, { method: "POST" });
(async () => {
    await new Promise((r) => setTimeout(r, 100));
    await post("/ebm-anp/api/v1/json/sessions");
    await post("/ebm-anp/api/v2/json/otvcchannel");
    await post("/ebm-anp/api/v1/json/validateOtvc");
    sessionStorage.setItem(${JSON.stringify(SESSION_TOKEN_KEY)}, "test-token");
    await fetch("/ebm-ai/api/v2/json/accounts");
})();
</script>`;

describe.skipIf(!existsSync(chromium.executablePath()))("waitForManualSignIn (real Chromium)", () => {
    let server: Server;
    let baseUrl: string;
    let profileDir: string;

    beforeAll(async () => {
        server = createServer((req, res) => {
            if (req.url === "/ebm-anp/api/v1/json/sessions") {
                res.writeHead(401, { "x-auth-token": "pending-token" }).end("{}");
            } else if (req.url?.startsWith("/ebm-")) {
                res.writeHead(200, { "content-type": "application/json" }).end("{}");
            } else {
                res.writeHead(200, { "content-type": "text/html" }).end(FAKE_SIMPLII_PAGE);
            }
        });
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterAll(async () => {
        await new Promise((resolve) => server.close(resolve));
    });

    beforeEach(() => {
        profileDir = mkdtempSync(join(tmpdir(), "profile-"));
    });

    afterEach(() => {
        rmSync(profileDir, { recursive: true, force: true });
    });

    it("detects a sign-in that needed a code", { timeout: 60_000 }, async () => {
        const result = await withBrowser({ profileDir, headless: true }, (page) =>
            waitForManualSignIn(page, { signOnUrl: `${baseUrl}/#/auth/signon`, timeoutMs: 20_000 }),
        );
        expect(result.otvcRequested).toBe(true);
        expect(result.durationMs).toBeGreaterThan(0);
    });
});
