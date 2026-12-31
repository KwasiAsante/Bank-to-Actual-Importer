// Content script. Runs only on Simplii's accounts app, which the page loads after the
// owner has signed in by hand; it never runs on the sign-on page and never touches the
// sign-in form. It reads and decodes the session token and keeps it here, in memory.
import type { ContentMessage } from "./messages.js";
import { isAccountsApp, NotSignedInError, SessionToken, TokenFormatError, waitForSessionToken } from "./session-token.js";
import { createSimpliiClient } from "./simplii-client.js";
import { type AccountProblemReason, describeAccounts, fetchAccounts, last4Of, matchAccounts } from "./accounts.js";
import { fetchTransactions } from "./transactions.js";
import { type AccountTransactions, buildImportRequest } from "./import-body.js";
import { finishRound } from "./round-end.js";
import { failureText, type PanelState } from "./panel-model.js";
import { ProgressPanel } from "./panel.js";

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

/** The panel on the page. It gets the token only to scrub it from anything it shows. */
const panel = new ProgressPanel(() => (sessionToken.present ? sessionToken.get() : undefined));

async function start(): Promise<void> {
    if (!isAccountsApp(location.href)) return;
    try {
        sessionToken.set(await waitForSessionToken(window.sessionStorage));
        console.info(`${LOG} signed in: token acquired`);
        tell({ type: "signed-in" });
        panel.show({ phase: "signed-in", accounts: [] });
        await checkOnLoad();
        if (__DEV_TOOLS__) {
            const { addCaptureButton } = await import("./dev/capture.js");
            addCaptureButton(simplii, LOG);
            const { addDevButton } = await import("./dev/button.js");
            addDevButton("Test round and sign out (dev)", 1, testRoundAndSignOut);
            const { addIdleTimerButton } = await import("./dev/idle-timer.js");
            await addIdleTimerButton(simplii, addDevButton, LOG);
            const { addIdCheckButton } = await import("./dev/id-check-button.js");
            await addIdCheckButton(simplii, addDevButton, LOG);
            const { addLineTypesButton } = await import("./dev/line-types-button.js");
            addLineTypesButton(simplii, addDevButton, LOG);
            const { addPendingCheckButton } = await import("./dev/pending-check-button.js");
            await addPendingCheckButton(simplii, addDevButton, LOG);
        }
    } catch (error) {
        if (error instanceof NotSignedInError || error instanceof TokenFormatError) {
            console.warn(`${LOG} ${error.message}`);
            panel.show({ phase: "failed", accounts: [], failure: failureText(error) });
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

const SKIP_REASONS: Record<AccountProblemReason, string> = {
    missing: "not found in Simplii",
    ambiguous: "more than one account ends in these digits",
    dormant: "dormant",
    "no-download": "Simplii offers no download",
};

/**
 * A read-only round without the importer, until sync rounds arrive (P1.7): lists the
 * accounts, fetches each downloadable account's last 30 days (#24) and builds the import
 * body (#69), showing each step in the panel. The body is not sent. Throws on any failure.
 */
async function checkRound(state: PanelState): Promise<void> {
    state.phase = "listing";
    panel.show(state);
    const accounts = await fetchAccounts(simplii);
    console.info(`${LOG} Simplii accounts (${accounts.length}):\n  ${describeAccounts(accounts).join("\n  ")}`);

    const { matched, problems } = matchAccounts(accounts, accounts.map((account) => last4Of(account.number)));
    const today = new Date();
    const range = { from: localDay(new Date(today.getTime() - 29 * 86_400_000)), to: localDay(today) };
    state.phase = "fetching";
    state.accounts = matched.map((account) => ({ last4: account.last4, state: "waiting" }));
    state.skipped = problems.map((problem) => ({ last4: problem.last4, reason: SKIP_REASONS[problem.reason] }));
    state.detail = `Last 30 days, ${range.from} to ${range.to}.`;
    panel.show(state);

    const items: AccountTransactions[] = [];
    for (const [i, account] of matched.entries()) {
        const row = state.accounts[i]!;
        row.state = "fetching";
        panel.show(state);
        try {
            const { transactions } = await fetchTransactions(simplii, account.id, range, "all");
            items.push({ account, transactions });
            row.state = "fetched";
            row.fetched = transactions.length;
        } catch (error) {
            row.state = "failed";
            throw error;
        }
        panel.show(state);
    }

    state.phase = "importing";
    panel.show(state);
    const body = buildImportRequest(items, { accountNumbers: accounts.map((account) => account.number), token: sessionToken.get() }, { dryRun: true });
    const bytes = new TextEncoder().encode(JSON.stringify(body)).length;
    const counts = items.map(({ account, transactions }) => `${account.last4}: ${transactions.length}`).join(", ");
    console.info(
        `${LOG} import body for ${range.from} to ${range.to} built, not sent: ${body.accounts.length} accounts (${counts}), ${bytes} bytes; ` +
            "only allowed fields, no card or account numbers, no token",
    );
    state.detail = `Last 30 days, ${range.from} to ${range.to}. Checked and ready; not sent (the importer isn't connected yet).`;
}

/** Shows a failure in the panel and the console. */
function showFailure(state: PanelState, error: unknown): void {
    state.phase = "failed";
    state.failure = failureText(error);
    panel.show(state);
    console.warn(`${LOG} check failed: ${state.failure.problem}`);
}

/** On page load: the check, without signing out (signing out on every visit would get in the owner's way). */
async function checkOnLoad(): Promise<void> {
    const state: PanelState = { phase: "signed-in", accounts: [] };
    try {
        await checkRound(state);
        state.phase = "done";
        panel.show(state);
    } catch (error) {
        showFailure(state, error);
    }
}

/**
 * Ends this round: signs out of Simplii with the page's own sign-out call, then drops the
 * token and tells the service worker. A failed sign-out is logged; it never replaces the
 * round's own result.
 */
function endRound<T>(state: PanelState, work: () => Promise<T>) {
    return finishRound(work, {
        endSession: () => {
            state.phase = "signing-out";
            panel.show(state);
            return simplii.endSession();
        },
        warn: (message) => console.warn(`${LOG} ${message}`),
        afterEnd: (session) => {
            state.signedOut = session.ended;
            sessionToken.clear();
            tell({ type: "session-ended", ended: session.ended });
        },
    });
}

/** Development builds only, until sync rounds arrive (P1.7): a whole round's shape, ending in sign-out. */
async function testRoundAndSignOut(): Promise<string> {
    const state: PanelState = { phase: "signed-in", accounts: [] };
    const outcome = await endRound(state, () => checkRound(state));
    if (outcome.ok) {
        state.phase = "done";
        panel.show(state);
    } else {
        showFailure(state, outcome.error);
    }
    const result = outcome.ok ? "round done" : "round failed";
    const session = outcome.session.ended ? `signed out (${outcome.session.how})` : "sign-out FAILED";
    console.info(`${LOG} test round: ${result}; ${session}. Reload the page: Simplii should ask you to sign in.`);
    return outcome.session.ended ? "Signed out: reload the page" : "Sign-out failed: see console";
}

/** The browser's local date as YYYY-MM-DD. */
function localDay(date: Date): string {
    return date.toLocaleDateString("en-CA");
}

void start();
