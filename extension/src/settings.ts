/**
 * The extension's settings: where the importer is, and the Control API key.
 *
 * Kept in `chrome.storage.local` only (never `sync`, so the key is not copied to
 * other devices through the owner's Google account). The importer URL must be on
 * the origin the manifest grants host permission for, fixed at build time.
 */

export interface Settings {
    importerUrl: string;
    apiKey: string;
}

/** The part of `chrome.storage.local` the settings use; tests pass a fake. */
export interface SettingsStorage {
    get(keys: string[]): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
}

export type SettingsResult =
    | { ok: true; settings: Settings }
    | { ok: false; errors: Partial<Record<keyof Settings, string>> };

const KEYS: (keyof Settings)[] = ["importerUrl", "apiKey"];

/** Checks what the owner typed on the options page. Trims both values. */
export function validateSettings(
    input: { importerUrl: string; apiKey: string },
    importerOrigin: string,
): SettingsResult {
    const errors: Partial<Record<keyof Settings, string>> = {};
    const apiKey = input.apiKey.trim();
    let importerUrl = input.importerUrl.trim();

    let url: URL | undefined;
    try {
        url = new URL(importerUrl);
    } catch {
        errors.importerUrl = "Enter a full URL, e.g. " + importerOrigin;
    }
    if (url) {
        if (url.protocol !== "http:" && url.protocol !== "https:") {
            errors.importerUrl = "Must start with http:// or https://";
        } else if (url.origin !== importerOrigin) {
            errors.importerUrl =
                `This build of the extension may only call ${importerOrigin}. ` +
                "To use another address, rebuild it with IMPORTER_ORIGIN set.";
        } else if (url.username || url.password) {
            errors.importerUrl = "Must not contain a user name or password";
        } else {
            // Store without a trailing slash, so paths can be appended as "/health".
            importerUrl = url.origin + url.pathname.replace(/\/+$/, "");
        }
    }

    if (apiKey === "") {
        errors.apiKey = "Enter the Control API key (the importer's api_key secret)";
    } else if (/\s/.test(apiKey)) {
        errors.apiKey = "Must not contain spaces or line breaks";
    }

    if (Object.keys(errors).length > 0) return { ok: false, errors };
    return { ok: true, settings: { importerUrl, apiKey } };
}

/** Reads the settings; a missing or wrong-typed value comes back as "". */
export async function loadSettings(storage: SettingsStorage): Promise<Settings> {
    const stored = await storage.get(KEYS);
    const text = (value: unknown) => (typeof value === "string" ? value : "");
    return { importerUrl: text(stored.importerUrl), apiKey: text(stored.apiKey) };
}

export async function saveSettings(storage: SettingsStorage, settings: Settings): Promise<void> {
    await storage.set({ importerUrl: settings.importerUrl, apiKey: settings.apiKey });
}

/** True when both settings are filled in, so the extension can call the importer. */
export function isConfigured(settings: Settings): boolean {
    return settings.importerUrl !== "" && settings.apiKey !== "";
}
