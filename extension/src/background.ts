// Service worker. Opens the options page when the extension is installed without
// settings, and hears from the content script when the owner has signed in. Talking
// to the importer comes in later issues (P1.7). It never receives the session token.
import { isContentMessage, isFromSimpliiTab } from "./messages.js";
import { isConfigured, loadSettings } from "./settings.js";

const LOG = "[simplii-importer]";

chrome.runtime.onInstalled.addListener(() => {
    void (async () => {
        if (!isConfigured(await loadSettings(chrome.storage.local))) {
            await chrome.runtime.openOptionsPage();
        }
    })();
});

chrome.runtime.onMessage.addListener((message: unknown, sender) => {
    if (!isFromSimpliiTab(sender, chrome.runtime.id) || !isContentMessage(message)) return;
    if (message.type === "signed-in") {
        console.info(`${LOG} signed in to Simplii in tab ${sender.tab?.id ?? "?"}`);
    } else if (message.type === "session-ended") {
        // P1.7: tell the importer here, which then closes the browser.
        console.info(`${LOG} round over in tab ${sender.tab?.id ?? "?"}: ${message.ended ? "signed out of Simplii" : "sign-out FAILED; the session may still be open"}`);
    } else {
        console.warn(`${LOG} session problem (${message.error}): ${message.message}`);
    }
});
