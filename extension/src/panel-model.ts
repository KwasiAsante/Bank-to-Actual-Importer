/**
 * What the progress panel on the Simplii page says (spec: Core logic step 11): the round's
 * phase, one line per account, and on failure what to do next. Pure, so the rules are
 * tested here: accounts appear only as their last 4 digits, free text has long digit runs
 * masked to the last 4, and the token is scrubbed from anything shown.
 */
import { ImportBodyError } from "./import-body.js";
import { NotSignedInError, TokenFormatError } from "./session-token.js";
import { maskDigits, SimpliiError, SimpliiForbiddenError, SimpliiUnauthorizedError } from "./simplii-client.js";

export type Phase = "signed-in" | "listing" | "fetching" | "importing" | "signing-out" | "done" | "failed";

export type AccountRowState = "waiting" | "fetching" | "fetched" | "imported" | "failed";

export interface AccountRow {
    last4: string;
    state: AccountRowState;
    /** Transactions fetched from Simplii. */
    fetched?: number;
    /** From the importer (P1.7). */
    added?: number;
    updated?: number;
}

export interface PanelState {
    phase: Phase;
    accounts: AccountRow[];
    /** Accounts left out, by last 4 and reason ("dormant", "no download"…). */
    skipped?: { last4: string; reason: string }[];
    /** A short extra line, e.g. the date range. Free text: masked before it is shown. */
    detail?: string;
    /** On failure: what went wrong and what to do next (see failureText). */
    failure?: { problem: string; nextStep: string };
    /** How the sign-out went, once tried. */
    signedOut?: boolean;
}

export type Tone = "busy" | "ok" | "error";

export interface PanelText {
    heading: string;
    tone: Tone;
    lines: string[];
    problem?: string;
    nextStep?: string;
}

const HEADINGS: Record<Phase, string> = {
    "signed-in": "Signed in",
    listing: "Finding your accounts…",
    fetching: "Fetching transactions…",
    importing: "Sending to the importer…",
    "signing-out": "Signing out of Simplii…",
    done: "Done",
    failed: "Stopped: nothing more was imported",
};

/** Only four digits ever stand for an account; anything else shows as "????". */
function safeLast4(value: string): string {
    return /^\d{4}$/.test(value) ? value : "????";
}

/** Free text as shown: token removed, digit runs longer than 4 masked to the last 4, length capped. */
export function safeText(text: string, token?: string): string {
    const scrubbed = token !== undefined && token !== "" ? text.split(token).join("[hidden]") : text;
    const masked = maskDigits(scrubbed);
    return masked.length > 200 ? `${masked.slice(0, 199)}…` : masked;
}

function accountLine(row: AccountRow): string {
    const name = `•••• ${safeLast4(row.last4)}`;
    switch (row.state) {
        case "waiting":
            return `${name}: waiting`;
        case "fetching":
            return `${name}: fetching…`;
        case "fetched":
            return `${name}: ${row.fetched ?? 0} fetched`;
        case "imported":
            return `${name}: ${row.added ?? 0} added, ${row.updated ?? 0} updated`;
        case "failed":
            return `${name}: failed`;
    }
}

/** The panel's text for a state. `token`, if given, is scrubbed from every free-text part. */
export function panelText(state: PanelState, token?: string): PanelText {
    const lines = state.accounts.map(accountLine);
    for (const skip of state.skipped ?? []) lines.push(`•••• ${safeLast4(skip.last4)}: skipped (${safeText(skip.reason, token)})`);
    if (state.detail !== undefined) lines.push(safeText(state.detail, token));
    if (state.signedOut !== undefined) lines.push(state.signedOut ? "Signed out of Simplii." : "Signing out of Simplii failed: sign out yourself.");

    const tone: Tone = state.phase === "failed" ? "error" : state.phase === "done" ? "ok" : "busy";
    const text: PanelText = { heading: HEADINGS[state.phase], tone, lines };
    if (state.failure !== undefined) {
        text.problem = safeText(state.failure.problem, token);
        text.nextStep = safeText(state.failure.nextStep, token);
    }
    return text;
}

/**
 * What went wrong and what to do next, for any error a round can hit. The problem text
 * comes from our own error messages, which hold no token and mask numbers; it is still
 * passed through safeText when shown.
 */
export function failureText(error: unknown): { problem: string; nextStep: string } {
    const problem = error instanceof Error ? error.message : "An unknown error.";
    if (error instanceof NotSignedInError) return { problem, nextStep: "Sign in to Simplii in this browser, then start a new round." };
    if (error instanceof TokenFormatError) {
        return { problem, nextStep: "Simplii may have changed how it signs you in. Nothing was imported; check the importer's logs and report it." };
    }
    if (error instanceof SimpliiUnauthorizedError) return { problem, nextStep: "Your Simplii session ended. Sign in again and start a new round." };
    if (error instanceof SimpliiForbiddenError) {
        return { problem, nextStep: "Simplii refused the request. Sign out, sign in again in this browser and start a new round. If it happens again, report it." };
    }
    if (error instanceof SimpliiError && error.status === 0) {
        return { problem, nextStep: "Simplii didn't answer. Check the server's internet connection, then start a new round." };
    }
    if (error instanceof SimpliiError) {
        return { problem, nextStep: "Simplii's reply wasn't what the tool expects, so nothing was imported. Start a new round later; if it fails again, Simplii may have changed: report it." };
    }
    if (error instanceof ImportBodyError) {
        return { problem, nextStep: "A safety check stopped the data before it left the browser, so nothing was sent. Report it; don't retry until it is fixed." };
    }
    return { problem, nextStep: "Nothing more was imported. Start a new round; if it fails again, check the importer's logs." };
}
