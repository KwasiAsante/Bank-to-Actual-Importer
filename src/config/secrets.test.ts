import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readSecret } from "./secrets.js";

const NAME = "test_secret";
const ENV_VAR = "TEST_SECRET";

describe("readSecret", () => {
    // Each test gets its own empty temp folder that stands in for /run/secrets.
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "secrets-"));
        // Start every test with the env var definitely unset,
        // so a value in your real environment can't affect the result.
        vi.stubEnv(ENV_VAR, undefined);
    });

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
        vi.unstubAllEnvs();
    });

    it("reads the secret from the file when it exists", () => {
        writeFileSync(join(dir, NAME), "from-file");
        expect(readSecret(NAME, ENV_VAR, dir)).toBe("from-file");
    });

    it("trims whitespace and trailing newlines from the file", () => {
        writeFileSync(join(dir, NAME), "  from-file\r\n");
        expect(readSecret(NAME, ENV_VAR, dir)).toBe("from-file");
    });

    it("prefers the file over the env var when both exist", () => {
        writeFileSync(join(dir, NAME), "from-file");
        vi.stubEnv(ENV_VAR, "from-env");
        expect(readSecret(NAME, ENV_VAR, dir)).toBe("from-file");
    });

    it("falls back to the env var when there is no file", () => {
        vi.stubEnv(ENV_VAR, "from-env");
        expect(readSecret(NAME, ENV_VAR, dir)).toBe("from-env");
    });

    it("treats an empty env var as missing", () => {
        vi.stubEnv(ENV_VAR, "");
        expect(() => readSecret(NAME, ENV_VAR, dir)).toThrow();
    });

    it("throws when neither the file nor the env var exists", () => {
        expect(() => readSecret(NAME, ENV_VAR, dir)).toThrow(/not found/i);
    });
});
