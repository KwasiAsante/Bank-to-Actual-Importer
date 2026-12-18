import { describe, expect, it } from "vitest";
import { isConfigured, loadSettings, saveSettings, validateSettings, type SettingsStorage } from "./settings.js";

const ORIGIN = "http://simplii-importer:3000";

/** An in-memory stand-in for chrome.storage.local. */
function fakeStorage(initial: Record<string, unknown> = {}): SettingsStorage & { data: Record<string, unknown> } {
    const data = { ...initial };
    return {
        data,
        async get(keys) {
            return Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]));
        },
        async set(items) {
            Object.assign(data, items);
        },
    };
}

describe("validateSettings", () => {
    it("accepts the build's origin and trims both values", () => {
        expect(validateSettings({ importerUrl: ` ${ORIGIN}/ `, apiKey: " k3y " }, ORIGIN)).toEqual({
            ok: true,
            settings: { importerUrl: ORIGIN, apiKey: "k3y" },
        });
    });

    it("keeps a path prefix, without the trailing slash", () => {
        const result = validateSettings({ importerUrl: `${ORIGIN}/api/`, apiKey: "k" }, ORIGIN);
        expect(result).toEqual({ ok: true, settings: { importerUrl: `${ORIGIN}/api`, apiKey: "k" } });
    });

    it("rejects another origin, because the manifest grants only the build's origin", () => {
        const result = validateSettings({ importerUrl: "http://192.168.1.10:3000", apiKey: "k" }, ORIGIN);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.errors.importerUrl).toContain("IMPORTER_ORIGIN");
    });

    it("rejects a different port on the same host", () => {
        expect(validateSettings({ importerUrl: "http://simplii-importer:3001", apiKey: "k" }, ORIGIN).ok).toBe(false);
    });

    it("rejects text that is not a URL, and other schemes", () => {
        expect(validateSettings({ importerUrl: "simplii-importer:3000", apiKey: "k" }, ORIGIN).ok).toBe(false);
        expect(validateSettings({ importerUrl: "not a url", apiKey: "k" }, ORIGIN).ok).toBe(false);
        expect(validateSettings({ importerUrl: "ftp://simplii-importer:3000", apiKey: "k" }, ORIGIN).ok).toBe(false);
    });

    it("rejects a URL with credentials in it", () => {
        const result = validateSettings({ importerUrl: "http://me:pw@simplii-importer:3000", apiKey: "k" }, ORIGIN);
        expect(result.ok).toBe(false);
    });

    it("requires an API key without spaces", () => {
        const empty = validateSettings({ importerUrl: ORIGIN, apiKey: "   " }, ORIGIN);
        const spaced = validateSettings({ importerUrl: ORIGIN, apiKey: "two words" }, ORIGIN);
        expect(empty.ok || spaced.ok).toBe(false);
        if (!empty.ok) expect(Object.keys(empty.errors)).toEqual(["apiKey"]);
    });

    it("reports both fields at once", () => {
        const result = validateSettings({ importerUrl: "", apiKey: "" }, ORIGIN);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(Object.keys(result.errors).sort()).toEqual(["apiKey", "importerUrl"]);
    });

    it("never echoes the API key in an error", () => {
        const result = validateSettings({ importerUrl: "bad", apiKey: "secret value" }, ORIGIN);
        expect(JSON.stringify(result)).not.toContain("secret");
    });
});

describe("loadSettings / saveSettings", () => {
    it("round-trips through storage", async () => {
        const storage = fakeStorage();
        await saveSettings(storage, { importerUrl: ORIGIN, apiKey: "k" });
        expect(await loadSettings(storage)).toEqual({ importerUrl: ORIGIN, apiKey: "k" });
    });

    it("returns empty strings when nothing or the wrong type is stored", async () => {
        expect(await loadSettings(fakeStorage())).toEqual({ importerUrl: "", apiKey: "" });
        expect(await loadSettings(fakeStorage({ importerUrl: 42, apiKey: null }))).toEqual({ importerUrl: "", apiKey: "" });
    });

    it("writes only the two settings keys", async () => {
        const storage = fakeStorage();
        await saveSettings(storage, { importerUrl: ORIGIN, apiKey: "k" });
        expect(Object.keys(storage.data).sort()).toEqual(["apiKey", "importerUrl"]);
    });
});

describe("isConfigured", () => {
    it("needs both values", () => {
        expect(isConfigured({ importerUrl: ORIGIN, apiKey: "k" })).toBe(true);
        expect(isConfigured({ importerUrl: ORIGIN, apiKey: "" })).toBe(false);
        expect(isConfigured({ importerUrl: "", apiKey: "k" })).toBe(false);
    });
});
