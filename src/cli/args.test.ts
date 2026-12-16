import { describe, expect, it } from "vitest";
import { parseCommandLine } from "./args.js";

describe("parseCommandLine", () => {
    it.each([
        [["run"], { name: "run", dryRun: false }],
        [["run", "--dry-run"], { name: "run", dryRun: true }],
        [["login"], { name: "login" }],
        [["status"], { name: "status" }],
        [["serve"], { name: "serve" }],
    ])("parses %j", (argv, command) => {
        expect(parseCommandLine(argv)).toEqual({ kind: "command", command });
    });

    it.each([["help"], ["--help"], ["-h"], ["run", "--help"], ["login", "-h"]])("treats %j as help", (...argv) => {
        expect(parseCommandLine(argv)).toEqual({ kind: "help" });
    });

    it("rejects a missing command", () => {
        expect(parseCommandLine([])).toMatchObject({ kind: "usage-error", message: expect.stringMatching(/no command/i) });
    });

    it("rejects an unknown command", () => {
        expect(parseCommandLine(["import"])).toMatchObject({ kind: "usage-error", message: expect.stringContaining('"import"') });
    });

    it("rejects an unknown option", () => {
        expect(parseCommandLine(["run", "--dryrun"])).toMatchObject({ kind: "usage-error", message: expect.stringContaining("--dryrun") });
    });

    it("rejects an option that belongs to another command", () => {
        expect(parseCommandLine(["login", "--dry-run"])).toMatchObject({ kind: "usage-error" });
    });

    it("rejects extra positional arguments", () => {
        expect(parseCommandLine(["status", "now"])).toMatchObject({ kind: "usage-error" });
    });
});
