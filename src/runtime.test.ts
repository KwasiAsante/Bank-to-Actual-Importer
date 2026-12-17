import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

// @actual-app/api stores the budget with better-sqlite3, a native addon.
// better-sqlite3 13 is built for Node-API 10: on an older Node (22.12, 22.13)
// it loads, then crashes the process with a segfault in `new Database(...)`.
// No other test opens a real database, so this one guards the "engines" floor.

type Statement = { get(): unknown };
type Database = { prepare(sql: string): Statement; close(): void };
type DatabaseConstructor = new (filename: string) => Database;

const require = createRequire(import.meta.url);

describe("runtime", () => {
    it("has the Node-API version better-sqlite3 needs", () => {
        expect(Number(process.versions.napi)).toBeGreaterThanOrEqual(10);
    });

    it("opens and queries an in-memory SQLite database", () => {
        const Database = require("better-sqlite3") as DatabaseConstructor;
        const db = new Database(":memory:");
        try {
            expect(db.prepare("SELECT 1 AS one").get()).toEqual({ one: 1 });
        } finally {
            db.close();
        }
    });
});
