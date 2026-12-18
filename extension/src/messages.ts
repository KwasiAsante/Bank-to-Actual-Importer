/**
 * Messages from the content script (in the Simplii tab) to the service worker.
 * None of them ever carries the session token.
 */

export type ContentMessage =
    | { type: "signed-in" }
    | { type: "session-error"; error: "not-signed-in" | "token-format"; message: string }
    /** The round is over and the extension tried to sign out of Simplii (#22). */
    | { type: "session-ended"; ended: boolean };

export function isContentMessage(value: unknown): value is ContentMessage {
    if (typeof value !== "object" || value === null) return false;
    const message = value as Record<string, unknown>;
    if (message.type === "signed-in") return Object.keys(message).length === 1;
    if (message.type === "session-ended") return typeof message.ended === "boolean" && Object.keys(message).length === 2;
    return (
        message.type === "session-error" &&
        (message.error === "not-signed-in" || message.error === "token-format") &&
        typeof message.message === "string"
    );
}

/** Only our own content script, running on Simplii, may send these. */
export function isFromSimpliiTab(sender: { id?: string; url?: string; tab?: unknown }, extensionId: string): boolean {
    if (sender.id !== extensionId || sender.tab === undefined || sender.url === undefined) return false;
    try {
        return new URL(sender.url).origin === "https://online.simplii.com";
    } catch {
        return false;
    }
}
