import type { Page, Response } from "playwright";

/** Simplii's sign-on page, as linked from the "Sign on" button on https://www.simplii.com. */
export const SIGN_ON_URL =
    "https://online.simplii.com/ebm-resources/public/simplii/online-banking/client/index.html#/auth/signon";

/** Where the web app keeps the session token once signed in (spec → Recon findings). */
export const SESSION_TOKEN_KEY = "ebanking:session_token";

/** How long to wait for a person to finish signing in, code included (spec → Core logic step 3). */
export const DEFAULT_SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;

/** How long to wait for the token after the network says the sign-in succeeded. */
const TOKEN_GRACE_MS = 15_000;

export interface SignInResult {
    /** True if Simplii asked for a one-time verification code (OTVC) during this sign-in. */
    otvcRequested: boolean;
    /** From opening the sign-on page to being signed in. */
    durationMs: number;
}

export interface WaitForSignInOptions {
    timeoutMs?: number;
    /** Tests point this at a local server; the origin of this URL is the only one watched. */
    signOnUrl?: string;
    now?: () => number;
}

/** Nobody finished signing in before the timeout. */
export class SignInTimeoutError extends Error {
    override readonly name = "SignInTimeoutError";
    constructor(
        readonly timeoutMs: number,
        readonly otvcRequested: boolean,
    ) {
        super(
            `Sign-in was not finished within ${Math.round(timeoutMs / 60_000)} minutes` +
                (otvcRequested ? " (Simplii asked for a verification code)." : "."),
        );
    }
}

/** The browser window was closed before sign-in finished. */
export class SignInCancelledError extends Error {
    override readonly name = "SignInCancelledError";
    constructor(readonly otvcRequested: boolean) {
        super("The browser window was closed before sign-in finished.");
    }
}

/**
 * Simplii refused the sign-in itself (HTTP 403), which is different from a wrong password.
 * Seen on Dec 16, 2026 when signing in from a Playwright-controlled browser: most likely
 * Simplii's bot protection. Waiting longer does not help, so this ends the wait at once.
 */
export class SignInRefusedError extends Error {
    override readonly name = "SignInRefusedError";
    constructor(readonly status: number) {
        super(
            `Simplii refused the sign-in (HTTP ${status}). It may be blocking automated browsers; ` +
                "check that signing in works in your everyday browser.",
        );
    }
}

/** What one network response tells us about the sign-in. */
export type SignInSignal = "otvc" | "signed-in" | "refused" | null;

export interface ResponseFacts {
    method: string;
    url: string;
    status: number;
    /** The response carried an `x-auth-token` header (only its presence; never the value). */
    hasAuthToken: boolean;
}

/**
 * Reads the sign-in state from Simplii's JSON API traffic (spec → Endpoints observed),
 * which is steadier than the page's layout:
 * - POST `/ebm-anp/api/v1/json/sessions`: 2xx = signed in; 401 with a token = a code is needed;
 *   403 = Simplii refused the sign-in outright.
 * - `/ebm-anp/api/v2/json/otvcchannel`: the person is choosing where to get the code.
 * - `/ebm-anp/api/v1/json/validateOtvc`: 2xx = code accepted, signed in.
 * - Any 2xx from the account API `/ebm-ai/api/` only happens once signed in.
 * Only responses from `origin` count, so third-party scripts on the page are ignored.
 */
export function classifyResponse(facts: ResponseFacts, origin: string): SignInSignal {
    let url: URL;
    try {
        url = new URL(facts.url);
    } catch {
        return null;
    }
    if (url.origin !== origin) return null;

    const path = url.pathname;
    const ok = facts.status >= 200 && facts.status < 300;
    if (path.endsWith("/ebm-anp/api/v1/json/sessions") && facts.method === "POST") {
        if (ok) return "signed-in";
        if (facts.status === 403) return "refused";
        // A wrong password is also refused; only a refusal that hands out a token means "code needed".
        return facts.status === 401 && facts.hasAuthToken ? "otvc" : null;
    }
    if (path.endsWith("/otvcchannel")) return "otvc";
    if (path.endsWith("/validateOtvc")) return ok ? "signed-in" : "otvc";
    if (path.includes("/ebm-ai/api/") && ok) return "signed-in";
    return null;
}

function factsOf(response: Response): ResponseFacts {
    return {
        method: response.request().method(),
        url: response.url(),
        status: response.status(),
        hasAuthToken: response.headers()["x-auth-token"] !== undefined,
    };
}

/**
 * Opens Simplii's sign-on page and waits while a person signs in (card, password and any
 * verification code are typed by them, in the window). Resolves once signed in and the
 * session token is in `sessionStorage`; the token itself is not read here (see #13).
 *
 * Throws SignInTimeoutError if sign-in is not finished in time, SignInCancelledError
 * if the window is closed first, and SignInRefusedError if Simplii refuses the sign-in.
 */
export async function waitForManualSignIn(page: Page, options: WaitForSignInOptions = {}): Promise<SignInResult> {
    const { timeoutMs = DEFAULT_SIGN_IN_TIMEOUT_MS, signOnUrl = SIGN_ON_URL, now = Date.now } = options;
    const origin = new URL(signOnUrl).origin;
    const started = now();
    let otvcRequested = false;

    type Outcome = "signed-in" | "refused" | "closed" | "timeout";
    let refusedStatus = 0;
    let settle!: (outcome: Outcome) => void;
    const outcome = new Promise<Outcome>((resolve) => {
        settle = resolve;
    });
    const onResponse = (response: Response): void => {
        const signal = classifyResponse(factsOf(response), origin);
        if (signal === "otvc") otvcRequested = true;
        else if (signal === "signed-in") settle("signed-in");
        else if (signal === "refused") {
            refusedStatus = response.status();
            settle("refused");
        }
    };
    const onClose = (): void => settle("closed");

    // Listen before navigating, so nothing the page does early is missed.
    page.on("response", onResponse);
    page.on("close", onClose);
    const timer = setTimeout(() => settle("timeout"), timeoutMs);
    try {
        try {
            await page.goto(signOnUrl);
        } catch (error) {
            if (page.isClosed()) throw new SignInCancelledError(otvcRequested);
            throw new Error(`Could not open Simplii's sign-on page (${signOnUrl}). Check the internet connection.`, {
                cause: error,
            });
        }

        const result = await outcome;
        if (result === "timeout") throw new SignInTimeoutError(timeoutMs, otvcRequested);
        if (result === "closed") throw new SignInCancelledError(otvcRequested);
        if (result === "refused") throw new SignInRefusedError(refusedStatus);

        try {
            await page.waitForFunction(
                (key) =>
                    (globalThis as unknown as { sessionStorage: { getItem(k: string): string | null } }).sessionStorage.getItem(
                        key,
                    ) !== null,
                SESSION_TOKEN_KEY,
                { timeout: TOKEN_GRACE_MS },
            );
        } catch (error) {
            if (page.isClosed()) throw new SignInCancelledError(otvcRequested);
            throw new Error(
                `Simplii reported a successful sign-in, but no session token appeared in sessionStorage["${SESSION_TOKEN_KEY}"]. ` +
                    "Simplii may have changed its web app.",
                { cause: error },
            );
        }
        return { otvcRequested, durationMs: now() - started };
    } finally {
        clearTimeout(timer);
        page.off("response", onResponse);
        page.off("close", onClose);
    }
}
