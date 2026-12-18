import { describe, expect, it } from "vitest";
import { buildManifest, chromeVersion, DEFAULT_IMPORTER_ORIGIN, parseImporterOrigin } from "./manifest.js";

describe("parseImporterOrigin", () => {
    it("defaults to the importer's name on the compose network", () => {
        expect(parseImporterOrigin(undefined)).toBe(DEFAULT_IMPORTER_ORIGIN);
        expect(parseImporterOrigin("  ")).toBe(DEFAULT_IMPORTER_ORIGIN);
    });

    it("accepts an http(s) origin, with or without a trailing slash", () => {
        expect(parseImporterOrigin("http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
        expect(parseImporterOrigin("https://importer.example.org/")).toBe("https://importer.example.org");
    });

    it("rejects paths, credentials, queries and other schemes", () => {
        for (const bad of ["http://h:3000/api", "http://u:p@h:3000", "http://h:3000/?x=1", "ftp://h", "h:3000", "nope"]) {
            expect(() => parseImporterOrigin(bad)).toThrow(/IMPORTER_ORIGIN/);
        }
    });
});

describe("chromeVersion", () => {
    it("keeps plain versions and drops pre-release tags", () => {
        expect(chromeVersion("1.0.0")).toBe("1.0.0");
        expect(chromeVersion("1.2.3-beta.1")).toBe("1.2.3");
    });

    it("rejects what Chrome would refuse", () => {
        expect(() => chromeVersion("1.2.3.4.5")).toThrow();
        expect(() => chromeVersion("1.70000.0")).toThrow();
        expect(() => chromeVersion("v1")).toThrow();
    });
});

describe("buildManifest", () => {
    const manifest = buildManifest({ version: "1.0.0", importerOrigin: "http://simplii-importer:3000" });

    it("is Manifest V3 with a module service worker and an options page", () => {
        expect(manifest.manifest_version).toBe(3);
        expect(manifest.background).toEqual({ service_worker: "background.js", type: "module" });
        expect(manifest.options_ui.page).toBe("options.html");
    });

    it("asks for exactly Simplii and the importer as hosts", () => {
        expect(manifest.host_permissions).toEqual(["https://online.simplii.com/*", "http://simplii-importer:3000/*"]);
    });

    it("runs the content script only on the accounts app, inside the Simplii host permission", () => {
        expect(manifest.content_scripts).toEqual([
            {
                matches: ["https://online.simplii.com/ebm-resources/public/simplii/online-banking/accounts/*"],
                js: ["content.js"],
                run_at: "document_idle",
            },
        ]);
    });

    it("marks development builds in the name, with the same permissions", () => {
        const dev = buildManifest({ version: "1.0.0", importerOrigin: "http://simplii-importer:3000", dev: true });
        expect(dev.name).toBe("Simplii to Actual importer (dev)");
        expect(dev.permissions).toEqual(manifest.permissions);
        expect(dev.host_permissions).toEqual(manifest.host_permissions);
    });

    it("asks for no permission beyond storage", () => {
        expect(manifest.permissions).toEqual(["storage"]);
        expect(manifest).not.toHaveProperty("optional_host_permissions");
        expect(manifest).not.toHaveProperty("optional_permissions");
    });
});
