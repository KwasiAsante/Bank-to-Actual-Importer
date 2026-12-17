// Options page: the importer URL and the Control API key, saved to chrome.storage.local.
import { EXTENSION_VERSION, IMPORTER_ORIGIN } from "./build-info.js";
import { loadSettings, saveSettings, validateSettings } from "./settings.js";

function element<T extends HTMLElement>(id: string): T {
    const found = document.getElementById(id);
    if (!found) throw new Error(`Options page is missing #${id}`);
    return found as T;
}

const form = element<HTMLFormElement>("settings");
const urlInput = element<HTMLInputElement>("importer-url");
const keyInput = element<HTMLInputElement>("api-key");
const urlError = element<HTMLElement>("importer-url-error");
const keyError = element<HTMLElement>("api-key-error");
const status = element<HTMLElement>("status");

element<HTMLElement>("allowed-origin").textContent = IMPORTER_ORIGIN;
element<HTMLElement>("version").textContent = EXTENSION_VERSION;
urlInput.placeholder = IMPORTER_ORIGIN;

async function show(): Promise<void> {
    const settings = await loadSettings(chrome.storage.local);
    urlInput.value = settings.importerUrl || IMPORTER_ORIGIN;
    // The saved key is never put back into the page; an empty field keeps it.
    keyInput.value = "";
    keyInput.placeholder = settings.apiKey ? "Saved. Leave empty to keep it." : "Paste the Control API key";
}

form.addEventListener("submit", (event) => {
    event.preventDefault();
    void (async () => {
        status.textContent = "";
        const saved = await loadSettings(chrome.storage.local);
        const apiKey = keyInput.value === "" ? saved.apiKey : keyInput.value;
        const result = validateSettings({ importerUrl: urlInput.value, apiKey }, IMPORTER_ORIGIN);
        urlError.textContent = result.ok ? "" : (result.errors.importerUrl ?? "");
        keyError.textContent = result.ok ? "" : (result.errors.apiKey ?? "");
        if (!result.ok) return;
        await saveSettings(chrome.storage.local, result.settings);
        status.textContent = "Saved.";
        await show();
    })();
});

void show();
