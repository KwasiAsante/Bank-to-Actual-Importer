// Builds the unpacked extension into extension/dist/.
//   npm run build:extension
//   IMPORTER_ORIGIN=http://127.0.0.1:3000 npm run build:extension   (another importer address)
// Load it in Chromium: chrome://extensions → Developer mode → Load unpacked → extension/dist.
import { build } from "esbuild";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildManifest, parseImporterOrigin } from "./src/manifest.js";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "src");
const out = join(here, "dist");

const pkg = JSON.parse(await readFile(join(here, "..", "package.json"), "utf8")) as { version: string };
const importerOrigin = parseImporterOrigin(process.env.IMPORTER_ORIGIN);
// --dev (npm run build:extension:dev) adds development tools (the masked-sample capture button, #21). Never deploy a dev build.
const dev = process.argv.includes("--dev") || process.env.EXTENSION_DEV === "1";
const manifest = buildManifest({ version: pkg.version, importerOrigin, dev });

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const common = {
    outdir: out,
    bundle: true, // shared code (e.g. from ../src) is bundled in; the extension can't import from node_modules at runtime
    platform: "browser",
    target: "chrome120",
    sourcemap: true,
    legalComments: "none",
    logLevel: "warning",
    define: {
        __IMPORTER_ORIGIN__: JSON.stringify(importerOrigin),
        __EXTENSION_VERSION__: JSON.stringify(manifest.version),
        __DEV_TOOLS__: JSON.stringify(dev),
    },
} as const;

// The service worker and the options page load as ES modules.
await build({ ...common, entryPoints: { background: join(src, "background.ts"), options: join(src, "options.ts") }, format: "esm" });
// Content scripts are classic scripts in Chrome: one self-contained file.
await build({ ...common, entryPoints: { content: join(src, "content.ts") }, format: "iife" });

await copyFile(join(src, "options.html"), join(out, "options.html"));
await writeFile(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

console.log(`Extension ${manifest.version}${dev ? " (DEV BUILD: do not deploy)" : ""} built in ${out} (importer: ${importerOrigin})`);
