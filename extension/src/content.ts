// Content script. Runs only on Simplii's accounts app, which the page loads after the
// owner has signed in by hand; it never runs on the sign-on page and never touches the
// sign-in form. It reads and decodes the session token and keeps it here, in memory.
import type { ContentMessage } from "./messages.js";
import { isAccountsApp, NotSignedInError, SessionToken, TokenFormatError, waitForSessionToken } from "./session-token.js";
import { createSimpliiClient, SimpliiError } from "./simplii-client.js";
import { describeAccounts, fetchAccounts, last4Of, matchAccounts } from "./accounts.js";
import { fetchTransactions, sameTransactions } from "./transactions.js";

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
        await compareChunking(accounts);
    } catch (error) {
        if (!(error instanceof SimpliiError)) throw error;
        console.warn(`${LOG} Simplii check failed: ${error.message}`);
    }
}

/**
 * A read-only check of the paged fetch (#24) until sync rounds arrive (P1.7): for each
 * downloadable account, fetches the last 30 days with `weekly` and with `all` chunking
 * and logs only the counts and whether the two agree. Nothing is kept or sent.
 */
async function compareChunking(accounts: Awaited<ReturnType<typeof fetchAccounts>>): Promise<void> {
    const { matched } = matchAccounts(accounts, accounts.map((account) => last4Of(account.number)));
    const today = new Date();
    const from = new Date(today.getTime() - 29 * 86_400_000);
    const range = { from: localDay(from), to: localDay(today) };
    const lines: string[] = [];
    for (const account of matched) {
        try {
            const weekly = await fetchTransactions(simplii, account.id, range, "weekly");
            const all = await fetchTransactions(simplii, account.id, range, "all");
            const same = sameTransactions(weekly.transactions, all.transactions);
            lines.push(
                `${account.last4}: weekly ${weekly.transactions.length} (${weekly.pages} calls, ${weekly.emptyWindows} empty), ` +
                    `all ${all.transactions.length} (${all.pages} calls, ${all.emptyWindows} empty): ${same ? "same" : "DIFFERENT"}`,
            );
        } catch (error) {
            if (!(error instanceof SimpliiError)) throw error;
            lines.push(`${account.last4}: failed: ${error.message}`);
        }
    }
    console.info(`${LOG} transactions ${range.from} to ${range.to}:\n  ${lines.join("\n  ")}`);
}

/** The browser's local date as YYYY-MM-DD. */
function localDay(date: Date): string {
    return date.toLocaleDateString("en-CA");
}

void start();
