/**
 * Every call the extension makes to Simplii goes through here: the base URL, the
 * endpoints, the headers the accounts page itself sends, and typed errors.
 * (The session token's storage key lives in session-token.ts.)
 *
 * Read-only by design: the client can only send GET requests (spec: Security rules).
 * Runs in the content script, so requests go to Simplii's own origin with the
 * page's cookies, like the page's own calls.
 */

export const SIMPLII_ORIGIN = "https://online.simplii.com";

export const ENDPOINTS = {
    accounts: "/ebm-ai/api/v2/json/accounts",
    transactions: "/ebm-ai/api/v1/json/transactions",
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

export interface SimpliiClient {
    /** GET an endpoint and return its parsed JSON body. */
    get(path: string, query?: Query): Promise<unknown>;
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

export function createSimpliiClient(options: SimpliiClientOptions): SimpliiClient {
    const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    const timeoutMs = options.timeoutMs ?? 30_000;

    return {
        async get(path, query) {
            if (!path.startsWith("/ebm-")) throw new Error(`Not a Simplii API path: ${maskDigits(path)}`);
            const url = new URL(path, SIMPLII_ORIGIN);
            for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, String(value));

            // Throws NotSignedInError before any request when no token is held.
            const token = options.token();
            let response: Response;
            try {
                response = await doFetch(url.toString(), {
                    method: "GET",
                    headers: simpliiHeaders(token),
                    credentials: "include",
                    cache: "no-store",
                    signal: AbortSignal.timeout(timeoutMs),
                });
            } catch (error) {
                const reason = error instanceof Error && error.name === "TimeoutError" ? `timed out after ${timeoutMs} ms` : "network error";
                throw new SimpliiResponseError(`Simplii GET ${path}: ${reason}`, 0, undefined, path);
            }

            let body: unknown;
            let parsed = true;
            try {
                body = await response.json();
            } catch {
                parsed = false;
            }

            if (response.ok) {
                if (!parsed) throw new SimpliiResponseError(`Simplii GET ${path}: ${response.status} but the body is not JSON`, response.status, undefined, path);
                return body;
            }

            // If Simplii ever echoed the token back in an error, it must not reach the message.
            const found = parsed ? errorCode(body) : undefined;
            const code = found !== undefined && token !== "" ? found.split(token).join("[token]") : found;
            const detail = `Simplii GET ${path}: ${response.status}${code ? ` (${code})` : ""}`;
            if (response.status === 401) throw new SimpliiUnauthorizedError(`${detail}: the session has ended; sign in again`, 401, code, path);
            if (response.status === 403) throw new SimpliiForbiddenError(`${detail}: Simplii refused the request`, 403, code, path);
            throw new SimpliiResponseError(detail, response.status, code, path);
        },
    };
}
