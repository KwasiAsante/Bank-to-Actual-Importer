/**
 * Builds manifest.json. Host permissions are exactly Simplii and the importer's
 * origin, which is fixed when the extension is built (spec: Security rules).
 */

export const SIMPLII_MATCH = "https://online.simplii.com/*";
/** The content script runs only on the accounts app, never on the sign-on page. */
export const ACCOUNTS_APP_MATCH = "https://online.simplii.com/ebm-resources/public/simplii/online-banking/accounts/*";
export const DEFAULT_IMPORTER_ORIGIN = "http://simplii-importer:3000";

/**
 * Checks IMPORTER_ORIGIN: an http(s) origin only (scheme, host, optional port),
 * so it can become a host-permission match pattern.
 */
export function parseImporterOrigin(value: string | undefined): string {
    const text = (value ?? "").trim() || DEFAULT_IMPORTER_ORIGIN;
    let url: URL;
    try {
        url = new URL(text);
    } catch {
        throw new Error(`IMPORTER_ORIGIN must be a URL like ${DEFAULT_IMPORTER_ORIGIN}, got "${text}"`);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error(`IMPORTER_ORIGIN must use http or https, got "${text}"`);
    }
    if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
        throw new Error(`IMPORTER_ORIGIN must be only scheme, host and port (no path), got "${text}"`);
    }
    return url.origin;
}

/** Chrome accepts 1 to 4 dot-separated whole numbers, each 0–65535. */
export function chromeVersion(packageVersion: string): string {
    const core = packageVersion.split(/[-+]/)[0] ?? "";
    const parts = core.split(".");
    const valid = parts.length >= 1 && parts.length <= 4 && parts.every((p) => /^\d+$/.test(p) && Number(p) <= 65535);
    if (!valid) throw new Error(`Version "${packageVersion}" can't be used as a Chrome extension version`);
    return core;
}

export function buildManifest(options: { version: string; importerOrigin: string; dev?: boolean }) {
    return {
        manifest_version: 3,
        name: options.dev ? "Simplii to Actual importer (dev)" : "Simplii to Actual importer",
        description: "Reads your Simplii transactions after you sign in and sends them to your own importer for Actual Budget.",
        version: chromeVersion(options.version),
        permissions: ["storage"],
        host_permissions: [SIMPLII_MATCH, `${options.importerOrigin}/*`],
        background: { service_worker: "background.js", type: "module" },
        options_ui: { page: "options.html", open_in_tab: false },
        content_scripts: [{ matches: [ACCOUNTS_APP_MATCH], js: ["content.js"], run_at: "document_idle" }],
    };
}
