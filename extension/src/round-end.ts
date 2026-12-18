/**
 * Ends the Simplii session when a round finishes, whether it succeeded, failed or was
 * cancelled (spec: Core logic step 12). Signing out is best effort: if it fails, that is
 * logged and reported, but the round's own result (or error) is what the caller gets.
 */
import type { EndSessionResult } from "./simplii-client.js";

/** How the sign-out went. `failed` carries a message that is safe to log (no token, numbers masked). */
export type SessionEnd = { ended: true; how: EndSessionResult } | { ended: false; error: string };

export type RoundOutcome<T> = { ok: true; value: T; session: SessionEnd } | { ok: false; error: unknown; session: SessionEnd };

export interface FinishRoundOptions {
    /** Signs out (SimpliiClient.endSession). */
    endSession: () => Promise<EndSessionResult>;
    /** Runs after the sign-out attempt, whatever happened: drop the token, tell the service worker. */
    afterEnd?: (session: SessionEnd) => void;
    /** Where a failed sign-out is reported. */
    warn?: (message: string) => void;
}

/** Signs out, never throwing: a failure comes back as `{ ended: false }`. */
export async function endSessionSafely(endSession: () => Promise<EndSessionResult>): Promise<SessionEnd> {
    try {
        return { ended: true, how: await endSession() };
    } catch (error) {
        return { ended: false, error: error instanceof Error ? error.message : "unknown error" };
    }
}

/**
 * Runs the round's work, then always ends the session. The work's value or error is
 * returned as is, next to how the sign-out went; a sign-out failure never replaces it.
 */
export async function finishRound<T>(work: () => Promise<T>, options: FinishRoundOptions): Promise<RoundOutcome<T>> {
    let outcome: { ok: true; value: T } | { ok: false; error: unknown };
    try {
        outcome = { ok: true, value: await work() };
    } catch (error) {
        outcome = { ok: false, error };
    }

    const session = await endSessionSafely(options.endSession);
    if (!session.ended) options.warn?.(`signing out of Simplii failed: ${session.error}`);
    try {
        options.afterEnd?.(session);
    } catch {
        // Clean-up must not hide the round's result either.
    }
    return { ...outcome, session };
}
