// Content script. Runs only on Simplii's accounts app, which the page loads after the
// owner has signed in by hand; it never runs on the sign-on page and never touches the
// sign-in form. It reads and decodes the session token and keeps it here, in memory.
import type { ContentMessage } from "./messages.js";
import { isAccountsApp, NotSignedInError, SessionToken, TokenFormatError, waitForSessionToken } from "./session-token.js";
import { createSimpliiClient, ENDPOINTS, SimpliiError } from "./simplii-client.js";
import { describeIssues, SimpliiAccountsResponseSchema } from "../../src/shared/simplii-schemas.js";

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
 * One read-only call, the same one the accounts page makes, to confirm the token and
 * headers are accepted and the reply has the expected shape. Logs only the status, a
 * count, and (on a mismatch) field paths, never values. Replaced by the account
 * listing in #23.
 */
async function checkConnection(): Promise<void> {
    try {
        const parsed = SimpliiAccountsResponseSchema.safeParse(await simplii.get(ENDPOINTS.accounts));
        if (parsed.success) {
            console.info(`${LOG} Simplii API check: 200, ${parsed.data.accounts.length} accounts, shape as expected`);
        } else {
            console.warn(`${LOG} Simplii API check: 200, but the accounts shape changed: ${describeIssues(parsed.error)}`);
        }
    } catch (error) {
        if (!(error instanceof SimpliiError)) throw error;
        console.warn(`${LOG} Simplii API check failed: ${error.message}`);
    }
}

void start();
