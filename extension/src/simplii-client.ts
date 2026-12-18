/**
 * Every call the extension makes to Simplii goes through here: the base URL, the
 * endpoints, the headers the accounts page itself sends, and typed errors.
 * (The session token's storage key lives in session-token.ts.)
 *
 * Read-only by design: the client sends GET requests only, plus the one DELETE that
 * ends the session, as the page's own Sign out does (spec: Security rules, step 12).
 * Runs in the content script, so requests go to Simplii's own origin with the
 * page's cookies, like the page's own calls.
 */

export const SIMPLII_ORIGIN = "https://online.simplii.com";

export const ENDPOINTS = {
    accounts: "/ebm-ai/api/v2/json/accounts",
    transactions: "/ebm-ai/api/v1/json/transactions",
    /** GET keeps the session alive; DELETE signs out (spec: Endpoints observed). */
    session: "/ebm-anp/api/v1/json/sessions",
} as const;

/** Spec: Recon findings → Common headers. No content-type on GET. */
export function simpliiHeaders(token: string): Record<string, string> {
    return {
        "x-auth-token": token,
        accept: "application/json",
        "accept-language": "en",
        brand: "pcf",
        "client-type": "DEFAULT_WEB",
    };
}

/** Base class: every Simplii failure carries the HTTP status (0 when no response) and Simplii's code if any. */
export class SimpliiError extends Error {
    override name = "SimpliiError";
    constructor(
        message: string,
        readonly status: number,
        readonly code: string | undefined,
        readonly path: string,
    ) {
        super(message);
    }
}

/** 401: the session has ended or was never valid. Sign in again. */
export class SimpliiUnauthorizedError extends SimpliiError {
    override name = "SimpliiUnauthorizedError";
}

/** 403: refused. `api-precheck-fail` means the token or headers were not accepted. */
export class SimpliiForbiddenError extends SimpliiError {
    override name = "SimpliiForbiddenError";
}

/** Any other status, a body that isn't JSON, or no response at all: Simplii may have changed. */
export class SimpliiResponseError extends SimpliiError {
    override name = "SimpliiResponseError";
}

export type Query = Record<string, string | number | boolean>;

export interface SimpliiClientOptions {
    /** Returns the current session token; throws if there is none. */
    token: () => string;
    /** For tests. Defaults to the global fetch. */
    fetch?: typeof fetch;
    /** Per-request time limit in ms. Default 30 s. */
    timeoutMs?: number;
}

/** `ended`: Simplii accepted the sign-out. `already-ended`: it answered 401, so there was no session left. */
export type EndSessionResult = "ended" | "already-ended";

export interface SimpliiClient {
    /** GET an endpoint and return its parsed JSON body. */
    get(path: string, query?: Query): Promise<unknown>;
    /** Signs out: DELETE on the session endpoint, the only non-GET call. */
    endSession?(): Promise<EndSessionResult>;
}

/** Long digit runs (card or account numbers) are hidden before anything goes into an error. */
export function maskDigits(text: string): string {
    return text.replace(/\d{4,}/g, (digits) => "#".repeat(digits.length - 4) + digits.slice(-4));
}

/** Simplii's error bodies look like `{problems: [{code, details: {reason}}]}`; take what is there. */
export function errorCode(body: unknown): string | undefined {
    if (typeof body !== "object" || body === null) return undefined;
    const problems = (body as { problems?: unknown }).problems;
    const first: unknown = Array.isArray(problems) ? problems[0] : undefined;
    if (typeof first !== "object" || first === null) return undefined;
    const { code, details } = first as { code?: unknown; details?: unknown };
    const reason = typeof details === "object" && details !== null ? (details as { reason?: unknown }).reason : undefined;
    const value = typeof reason === "string" && reason !== "" ? reason : typeof code === "string" && code !== "" ? code : undefined;
    return value === undefined ? undefined : maskDigits(value).slice(0, 80);
}

export function createSimpliiClient(options: SimpliiClientOptions): Required<SimpliiClient> {
    const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    const timeoutMs = options.timeoutMs ?? 30_000;

    /** Sends one request; returns the response and its JSON body, if it had one. */
    async function send(method: "GET" | "DELETE", path: string, query?: Query): Promise<{ response: Response; body: unknown; parsed: boolean; token: string }> {
        if (!path.startsWith("/ebm-")) throw new Error(`Not a Simplii API path: ${maskDigits(path)}`);
        const url = new URL(path, SIMPLII_ORIGIN);
        for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, String(value));

        // Throws NotSignedInError before any request when no token is held.
        const token = options.token();
        let response: Response;
        try {
            response = await doFetch(url.toString(), {
                method,
                headers: simpliiHeaders(token),
                credentials: "include",
                cache: "no-store",
                signal: AbortSignal.timeout(timeoutMs),
            });
        } catch (error) {
            const reason = error instanceof Error && error.name === "TimeoutError" ? `timed out after ${timeoutMs} ms` : "network error";
            throw new SimpliiResponseError(`Simplii ${method} ${path}: ${reason}`, 0, undefined, path);
        }

        let body: unknown;
        let parsed = true;
        try {
            body = await response.json();
        } catch {
            parsed = false;
        }
        return { response, body, parsed, token };
    }

    /** The typed error for a failed response. */
    function failure(method: string, path: string, sent: { response: Response; body: unknown; parsed: boolean; token: string }): SimpliiError {
        const { response, token } = sent;
        // If Simplii ever echoed the token back in an error, it must not reach the message.
        const found = sent.parsed ? errorCode(sent.body) : undefined;
        const code = found !== undefined && token !== "" ? found.split(token).join("[token]") : found;
        const detail = `Simplii ${method} ${path}: ${response.status}${code ? ` (${code})` : ""}`;
        if (response.status === 401) return new SimpliiUnauthorizedError(`${detail}: the session has ended; sign in again`, 401, code, path);
        if (response.status === 403) return new SimpliiForbiddenError(`${detail}: Simplii refused the request`, 403, code, path);
        return new SimpliiResponseError(detail, response.status, code, path);
    }

    return {
        async get(path, query) {
            const sent = await send("GET", path, query);
            if (!sent.response.ok) throw failure("GET", path, sent);
            if (!sent.parsed) throw new SimpliiResponseError(`Simplii GET ${path}: ${sent.response.status} but the body is not JSON`, sent.response.status, undefined, path);
            return sent.body;
        },

        async endSession() {
            const path = ENDPOINTS.session;
            const sent = await send("DELETE", path);
            // Any 2xx ends it, with or without a body; 401 means there was no session to end.
            if (sent.response.ok) return "ended";
            if (sent.response.status === 401) return "already-ended";
            throw failure("DELETE", path, sent);
        },
    };
}
