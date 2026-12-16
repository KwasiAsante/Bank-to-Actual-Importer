import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE } from "./args.js";
import { defaultHandlers, type CommandHandlers } from "./commands.js";
import { main, type CliIO } from "./main.js";

const CARD = "4500123412341234";

const VALID_CONFIG = `
banks:
  - name: simplii
    startDate: "2026-01-01"
    otvcChannel: SMS
    accounts:
      - last4: "7993"
        actualAccount: "Chequing"
`;

describe("main", () => {
    // A temp folder holds config.yml and a secrets/ folder that stands in for /run/secrets.
    let dir: string;
    let secretsDir: string;
    let out: string;
    let err: string;
    let logs: string;

    function io(envOverrides: NodeJS.ProcessEnv = {}): CliIO {
        return {
            env: {
                ACTUAL_SERVER_URL: "http://actual:5006",
                ACTUAL_SYNC_ID: "sync-id",
                CONFIG_PATH: join(dir, "config.yml"),
                ...envOverrides,
            },
            secretsDir,
            logDestination: { write: (line: string) => void (logs += line) },
            stdout: (text) => void (out += text),
            stderr: (text) => void (err += text),
        };
    }

    /** Handlers that record which command ran instead of doing anything. */
    function recordingHandlers(calls: unknown[]): CommandHandlers {
        return {
            run: async (_ctx, command) => (calls.push(command), EXIT_OK),
            login: async (_ctx, command) => (calls.push(command), EXIT_OK),
            status: async (_ctx, command) => (calls.push(command), EXIT_OK),
            serve: async (_ctx, command) => (calls.push(command), EXIT_OK),
        };
    }

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "cli-"));
        secretsDir = join(dir, "secrets");
        mkdirSync(secretsDir);
        writeFileSync(join(dir, "config.yml"), VALID_CONFIG);
        writeFileSync(join(secretsDir, "actual_password"), "pw");
        out = "";
        err = "";
        logs = "";
    });

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
    });

    // Command line

    it("prints usage and exits 0 for --help", async () => {
        expect(await main(["--help"], io())).toBe(EXIT_OK);
        expect(out).toContain("Usage:");
    });

    it("prints usage to stderr and exits 2 for an unknown command", async () => {
        expect(await main(["import"], io())).toBe(EXIT_USAGE);
        expect(err).toContain('Unknown command "import"');
        expect(err).toContain("Usage:");
    });

    it("exits 2 with no command", async () => {
        expect(await main([], io())).toBe(EXIT_USAGE);
    });

    it("does not load config for help or usage errors", async () => {
        const broken = io({ ACTUAL_SERVER_URL: "" });
        expect(await main(["help"], broken)).toBe(EXIT_OK);
        expect(await main(["nope"], broken)).toBe(EXIT_USAGE);
    });

    // Dispatch

    it.each([
        [["run"], { name: "run", dryRun: false }],
        [["run", "--dry-run"], { name: "run", dryRun: true }],
        [["login"], { name: "login" }],
        [["status"], { name: "status" }],
        [["serve"], { name: "serve" }],
    ])("dispatches %j to its handler", async (argv, command) => {
        const calls: unknown[] = [];
        expect(await main(argv, io(), recordingHandlers(calls))).toBe(EXIT_OK);
        expect(calls).toEqual([command]);
    });

    it("returns the handler's exit code", async () => {
        const handlers = { ...recordingHandlers([]), status: async () => 7 };
        expect(await main(["status"], io(), handlers)).toBe(7);
    });

    // Startup errors: clean message, exit 1, no stack trace, no secret values

    it("reports invalid env vars cleanly", async () => {
        expect(await main(["status"], io({ ACTUAL_SYNC_ID: "", PORT: "abc" }))).toBe(EXIT_FAILURE);
        expect(err).toMatch(/^Startup failed: Invalid environment variables/);
        expect(err).toContain("ACTUAL_SYNC_ID");
        expect(err).toContain("PORT");
        expect(err).not.toMatch(/\n\s+at /);
    });

    it("reports a missing config file with its path", async () => {
        const path = join(dir, "missing.yml");
        expect(await main(["status"], io({ CONFIG_PATH: path }))).toBe(EXIT_FAILURE);
        expect(err).toContain(`Cannot load config file ${path}`);
        expect(err).not.toMatch(/\n\s+at /);
    });

    it("reports an invalid config file", async () => {
        writeFileSync(join(dir, "config.yml"), VALID_CONFIG.replace('"7993"', '"79"'));
        expect(await main(["status"], io())).toBe(EXIT_FAILURE);
        expect(err).toContain("Invalid config");
    });

    it("reports a missing required secret without printing other secret values", async () => {
        rmSync(join(secretsDir, "actual_password"));
        writeFileSync(join(secretsDir, "simplii_card"), CARD);
        expect(await main(["status"], io({ ACTUAL_PASSWORD: "" }))).toBe(EXIT_FAILURE);
        expect(err).toContain("actual_password");
        expect(err + out + logs).not.toContain(CARD);
    });

    // Command errors

    it("serve fails cleanly without the api_key secret", async () => {
        expect(await main(["serve"], io({ API_KEY: "" }))).toBe(EXIT_FAILURE);
        expect(err).toContain('serve failed: Secret "api_key" is required');
    });

    it("masks card numbers in a failing command's error", async () => {
        const handlers = {
            ...recordingHandlers([]),
            run: async () => {
                throw new Error(`card ${CARD} rejected`);
            },
        };
        expect(await main(["run"], io(), handlers)).toBe(EXIT_FAILURE);
        expect(err).toContain("run failed: card ****1234 rejected");
        expect(err + logs).not.toContain(CARD);
    });

    // Stubs

    it("stub commands say they are not implemented and exit 1", async () => {
        expect(await main(["login"], io(), defaultHandlers)).toBe(EXIT_FAILURE);
        expect(logs).toContain("login is not implemented yet");
    });
});
