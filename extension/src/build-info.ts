/**
 * Values the build fills in (esbuild `define`, see extension/build.mjs).
 * Only the bundled extension reads these; tests pass values in directly.
 */
declare const __IMPORTER_ORIGIN__: string;
declare const __EXTENSION_VERSION__: string;

export const IMPORTER_ORIGIN: string = __IMPORTER_ORIGIN__;
export const EXTENSION_VERSION: string = __EXTENSION_VERSION__;
