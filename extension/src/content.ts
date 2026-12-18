// Content script. Runs only on Simplii's accounts app, which the page loads after the
// owner has signed in by hand; it never runs on the sign-on page and never touches the
// sign-in form. It reads and decodes the session token and keeps it here, in memory.
import type { ContentMessage } from "./messages.js";
import { isAccountsApp, NotSignedInError, SessionToken, TokenFormatError, waitForSessionToken } from "./session-token.js";
import { createSimpliiClient, SimpliiError } from "./simplii-client.js";
import { describeAccounts, fetchAccounts, last4Of, matchAccounts } from "./accounts.js";
import { fetchTransactions } from "./transactions.js";
import { type AccountTransactions, buildImportRequest, ImportBodyError } from "./import-body.js";
import { finishRound } from "./round-end.js";

const LOG = "[simplii-importer]";

/** True only in development builds (npm run build:extension:dev); the dev tools are left out of other builds. */
declare const __DEV_TOOLS__: boolean;

/** The token for this round. Later issues (#18, #23, #24) use it from this script. */
const sessionToken = new SessionToken();

function tell(message: ContentMessage): void {
    chrome.runtime.sendMessage(message).catch(() => {
        // The service worker may be restarting; the round can still go on in this tab.
    });
}

async function start(): Promise<void> {
    if (!isAccountsApp(location.href)) return;
    try {
        sessionToken.set(await waitForSessionToken(window.sessionStorage));
        console.info(`${LOG} signed in: token acquired`);
        tell({ type: "signed-in" });
        await checkConnection();
        if (__DEV_TOOLS__) {
            const { addCaptureButton } = await import("./dev/capture.js");
            addCaptureButton(simplii, LOG);
            const { addDevButton } = await import("./dev/button.js");
            addDevButton("Test round and sign out (dev)", 1, testRoundAndSignOut);
        }
    } catch (error) {
        if (error instanceof NotSignedInError || error instanceof TokenFormatError) {
            console.warn(`${LOG} ${error.message}`);
            tell({
                type: "session-error",
                error: error instanceof TokenFormatError ? "token-format" : "not-signed-in",
                message: error.message,
            });
            return;
        }
        throw error;
    }
}

const simplii = createSimpliiClient({ token: () => sessionToken.get() });

/**
 * Lists the accounts (the same read-only call the accounts page makes) and logs one
 * line each: last 4 digits, kind and status. Matching them to the importer's sync plan
 * comes with the Control API (P1.7); until then this shows what a plan can contain.
 */
async function checkConnection(): Promise<void> {
    try {
        const accounts = await fetchAccounts(simplii);
        console.info(`${LOG} Simplii accounts (${accounts.length}):\n  ${describeAccounts(accounts).join("\n  ")}`);
        await checkImportBody(accounts);
    } catch (error) {
        if (!(error instanceof SimpliiError)) throw error;
        console.warn(`${LOG} Simplii check failed: ${error.message}`);
    }
}

/**
 * A read-only check until sync rounds arrive (P1.7): fetches each downloadable account's
 * last 30 days (#24) and builds the import body from them (#69). The body is not sent;
 * only its size is logged, after the checks that keep card and account numbers and the
 * token out of it.
 */
async function checkImportBody(accounts: Awaited<ReturnType<typeof fetchAccounts>>): Promise<void> {
    const { matched } = matchAccounts(accounts, accounts.map((account) => last4Of(account.number)));
    const today = new Date();
    const range = { from: localDay(new Date(today.getTime() - 29 * 86_400_000)), to: localDay(today) };
    const items: AccountTransactions[] = [];
    for (const account of matched) {
        const { transactions } = await fetchTransactions(simplii, account.id, range, "all");
        items.push({ account, transactions });
    }
    const counts = items.map(({ account, transactions }) => `${account.last4}: ${transactions.length}`).join(", ");
    try {
        const body = buildImportRequest(items, { accountNumbers: accounts.map((account) => account.number), token: sessionToken.get() }, { dryRun: true });
        const bytes = new TextEncoder().encode(JSON.stringify(body)).length;
        console.info(
            `${LOG} import body for ${range.from} to ${range.to} built, not sent: ${body.accounts.length} accounts (${counts}), ${bytes} bytes; ` +
                "only allowed fields, no card or account numbers, no token",
        );
    } catch (error) {
        if (!(error instanceof ImportBodyError)) throw error;
        console.warn(`${LOG} import body refused: ${error.message}`);
    }
}

/**
 * Ends this round: signs out of Simplii with the page's own sign-out call, then drops the
 * token and tells the service worker. A failed sign-out is logged; it never replaces the
 * round's own result.
 */
function endRound<T>(work: () => Promise<T>) {
    return finishRound(work, {
        endSession: () => simplii.endSession(),
        warn: (message) => console.warn(`${LOG} ${message}`),
        afterEnd: (session) => {
            sessionToken.clear();
            tell({ type: "session-ended", ended: session.ended });
        },
    });
}

/** Development builds only, until sync rounds arrive (P1.7): a whole round's shape, ending in sign-out. */
async function testRoundAndSignOut(): Promise<string> {
    const outcome = await endRound(async () => checkImportBody(await fetchAccounts(simplii)));
    const result = outcome.ok ? "round done" : `round failed: ${outcome.error instanceof Error ? outcome.error.message : "unknown error"}`;
    const session = outcome.session.ended ? `signed out (${outcome.session.how})` : "sign-out FAILED";
    console.info(`${LOG} test round: ${result}; ${session}. Reload the page: Simplii should ask you to sign in.`);
    return outcome.session.ended ? "Signed out: reload the page" : "Sign-out failed: see console";
}

/** The browser's local date as YYYY-MM-DD. */
function localDay(date: Date): string {
    return date.toLocaleDateString("en-CA");
}

void start();
