import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    loadSecrets,
    readOptionalSecret,
    readSecret,
    requireSecret,
    SECRET_SOURCES,
    type Secrets,
} from "./secrets.js";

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

    it("treats an empty file as missing and falls back to the env var", () => {
        writeFileSync(join(dir, NAME), "  \n");
        vi.stubEnv(ENV_VAR, "from-env");
        expect(readSecret(NAME, ENV_VAR, dir)).toBe("from-env");
    });
});

describe("readOptionalSecret", () => {
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "secrets-"));
        vi.stubEnv(ENV_VAR, undefined);
    });

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
        vi.unstubAllEnvs();
    });

    it("returns undefined when neither the file nor the env var exists", () => {
        expect(readOptionalSecret(NAME, ENV_VAR, dir)).toBeUndefined();
    });

    it("returns the file value when it exists", () => {
        writeFileSync(join(dir, NAME), "from-file\n");
        expect(readOptionalSecret(NAME, ENV_VAR, dir)).toBe("from-file");
    });

    it("returns the env value when there is no file", () => {
        vi.stubEnv(ENV_VAR, "from-env");
        expect(readOptionalSecret(NAME, ENV_VAR, dir)).toBe("from-env");
    });
});

describe("loadSecrets", () => {
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "secrets-"));
        // Unset every env fallback so the real environment can't leak in.
        for (const { envVar } of Object.values(SECRET_SOURCES)) {
            vi.stubEnv(envVar, undefined);
        }
    });

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
        vi.unstubAllEnvs();
    });

    it("loads every secret from files", () => {
        for (const { name } of Object.values(SECRET_SOURCES)) {
            writeFileSync(join(dir, name), `${name}-value`);
        }
        expect(loadSecrets(dir)).toEqual({
            actualPassword: "actual_password-value",
            actualEncryptionPassword: "actual_encryption_password-value",
            simpliiCard: "simplii_card-value",
            simpliiPassword: "simplii_password-value",
            apiKey: "api_key-value",
        });
    });

    it("mixes files and env fallbacks", () => {
        writeFileSync(join(dir, "actual_password"), "from-file");
        vi.stubEnv("API_KEY", "key-from-env");
        const secrets = loadSecrets(dir);
        expect(secrets.actualPassword).toBe("from-file");
        expect(secrets.apiKey).toBe("key-from-env");
    });

    it("leaves optional secrets undefined when missing", () => {
        writeFileSync(join(dir, "actual_password"), "pw");
        expect(loadSecrets(dir)).toEqual({
            actualPassword: "pw",
            actualEncryptionPassword: undefined,
            simpliiCard: undefined,
            simpliiPassword: undefined,
            apiKey: undefined,
        });
    });

    it("throws naming actual_password when it is missing", () => {
        expect(() => loadSecrets(dir)).toThrow(/"actual_password".*ACTUAL_PASSWORD/);
    });

    it("never puts secret values in error messages", () => {
        writeFileSync(join(dir, "simplii_card"), "4500123412341234");
        let message = "";
        try {
            loadSecrets(dir);
        } catch (error) {
            message = (error as Error).message;
        }
        expect(message).toMatch(/actual_password/);
        expect(message).not.toContain("4500123412341234");
    });
});

describe("requireSecret", () => {
    const secrets: Secrets = {
        actualPassword: "pw",
        actualEncryptionPassword: undefined,
        simpliiCard: undefined,
        simpliiPassword: undefined,
        apiKey: "key",
    };

    it("returns the value when present", () => {
        expect(requireSecret(secrets, "apiKey")).toBe("key");
    });

    it("throws naming the file and env var when missing", () => {
        expect(() => requireSecret(secrets, "simpliiCard")).toThrow(/"simplii_card".*SIMPLII_CARD/);
    });
});
