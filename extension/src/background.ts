// Service worker. For now it only opens the options page when the extension is
// installed without settings; reading Simplii and talking to the importer come in
// later issues (#13, #18, #23, #24).
import { isConfigured, loadSettings } from "./settings.js";

chrome.runtime.onInstalled.addListener(() => {
    void (async () => {
        if (!isConfigured(await loadSettings(chrome.storage.local))) {
            await chrome.runtime.openOptionsPage();
        }
    })();
});
