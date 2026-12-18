// Content script. Runs only on Simplii's accounts app, which the page loads after the
// owner has signed in by hand; it never runs on the sign-on page and never touches the
// sign-in form. It reads and decodes the session token and keeps it here, in memory.
import type { ContentMessage } from "./messages.js";
import { isAccountsApp, NotSignedInError, SessionToken, TokenFormatError, waitForSessionToken } from "./session-token.js";

const LOG = "[simplii-importer]";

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

void start();
