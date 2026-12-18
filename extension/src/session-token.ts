/**
 * Finding the owner's Simplii session after they sign in, and reading its token.
 *
 * The token is the value the page itself sends as `x-auth-token`. Simplii keeps it in
 * `sessionStorage["ebanking:session_token"]` as a JSON-encoded string (quote marks
 * included); sending it without decoding gives 403 `api-precheck-fail`
 * (spec: Recon findings → Common headers).
 *
 * Nothing here logs, stores or returns the token anywhere but to the caller, and no
 * error message contains it.
 */

export const SESSION_TOKEN_KEY = "ebanking:session_token";

/** The accounts app the page loads after a successful sign-in (spec: Endpoints observed). */
export const ACCOUNTS_APP_PATH = "/ebm-resources/public/simplii/online-banking/accounts/";

/** The part of `window.sessionStorage` this module reads. */
export type TokenStorage = Pick<Storage, "getItem">;

/** No session token yet: the owner hasn't finished signing in, or the session ended. */
export class NotSignedInError extends Error {
    override readonly name = "NotSignedInError";
    constructor(message = "Not signed in to Simplii: no session token in this tab") {
        super(message);
    }
}

/** A token is stored, but not in the shape Simplii used when this was built: Simplii may have changed. */
export class TokenFormatError extends Error {
    override readonly name = "TokenFormatError";
}

/** True on the accounts app, which Simplii loads only after sign-in. */
export function isAccountsApp(url: string): boolean {
    try {
        const { origin, pathname } = new URL(url);
        return origin === "https://online.simplii.com" && pathname.startsWith(ACCOUNTS_APP_PATH);
    } catch {
        return false;
    }
}

/**
 * Reads and decodes the session token.
 * @throws NotSignedInError when there is none; TokenFormatError when it isn't a JSON-encoded string.
 */
export function readSessionToken(storage: TokenStorage): string {
    const stored = storage.getItem(SESSION_TOKEN_KEY);
    if (stored === null || stored.trim() === "") throw new NotSignedInError();

    let decoded: unknown;
    try {
        decoded = JSON.parse(stored);
    } catch {
        throw new TokenFormatError(`${SESSION_TOKEN_KEY} is not JSON-encoded any more; Simplii may have changed how it stores the token`);
    }
    if (typeof decoded !== "string") {
        throw new TokenFormatError(`${SESSION_TOKEN_KEY} holds a ${decoded === null ? "null" : typeof decoded}, not a string`);
    }
    // A header value: visible ASCII only, no spaces (also keeps quote marks from a double encoding out).
    if (decoded === "" || !/^[\x21-\x7e]+$/.test(decoded) || decoded.includes('"')) {
        throw new TokenFormatError(`${SESSION_TOKEN_KEY} does not look like a header token (length ${decoded.length})`);
    }
    return decoded;
}

export interface WaitOptions {
    /** How long to keep looking, in ms. Default 30 s. */
    timeoutMs?: number;
    /** How often to look, in ms. Default 500 ms. */
    intervalMs?: number;
    /** For tests. */
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
}

/**
 * Waits for the token to appear, for pages that store it a moment after loading.
 * A TokenFormatError is thrown at once: waiting won't fix it.
 */
export async function waitForSessionToken(storage: TokenStorage, options: WaitOptions = {}): Promise<string> {
    const timeoutMs = options.timeoutMs ?? 30_000;
    const intervalMs = options.intervalMs ?? 500;
    const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const now = options.now ?? Date.now;
    const deadline = now() + timeoutMs;

    for (;;) {
        try {
            return readSessionToken(storage);
        } catch (error) {
            if (!(error instanceof NotSignedInError) || now() >= deadline) throw error;
        }
        await sleep(intervalMs);
    }
}

/**
 * Holds the token in memory for one round. Lives in the content script's isolated
 * world, so the page's own scripts can't reach it; it is never written to
 * chrome.storage, logged, or sent to the service worker or the importer.
 */
export class SessionToken {
    #value: string | undefined;

    set(value: string): void {
        this.#value = value;
    }

    /** @throws NotSignedInError when no token is held. */
    get(): string {
        if (this.#value === undefined) throw new NotSignedInError("No session token held; sign in again");
        return this.#value;
    }

    get present(): boolean {
        return this.#value !== undefined;
    }

    clear(): void {
        this.#value = undefined;
    }

    /** Keeps the token out of JSON.stringify and console output by accident. */
    toJSON(): string {
        return this.present ? "[token held]" : "[no token]";
    }
}
