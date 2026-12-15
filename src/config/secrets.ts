import { existsSync, readFileSync } from "node:fs";

/**
 * Secrets come from Docker secret files, with an env-var fallback for local dev.
 *
 * With Docker Compose, a secret is mounted at /run/secrets/<secret name>,
 * whatever the source file on the host is called:
 *
 *   secrets:
 *     actual_password:
 *       file: ./secrets/actual_password.txt   # host file
 *   # → inside the container: /run/secrets/actual_password
 *
 * See https://docs.docker.com/compose/how-tos/use-secrets/
 */
export const DEFAULT_SECRETS_DIR = "/run/secrets";

/**
 * Reads a secret from `<dir>/<name>`, or else from the env var `envVar`.
 * Returns `undefined` when neither is set. An empty file or an empty env var
 * counts as not set. Surrounding whitespace and newlines are trimmed.
 */
export function readOptionalSecret(
    name: string,
    envVar: string,
    dir = DEFAULT_SECRETS_DIR,
): string | undefined {
    const path = `${dir}/${name}`;
    if (existsSync(path)) {
        const text = readFileSync(path, "utf-8").trim();
        if (text !== "") {
            return text;
        }
    }
    const fromEnv = process.env[envVar]?.trim();
    if (fromEnv != null && fromEnv !== "") {
        return fromEnv;
    }
    return undefined;
}

/**
 * Like `readOptionalSecret`, but throws when the secret is not set.
 * The error names the secret, its file path and env var, never a value.
 */
export function readSecret(name: string, envVar: string, dir = DEFAULT_SECRETS_DIR): string {
    const value = readOptionalSecret(name, envVar, dir);
    if (value === undefined) {
        throw new Error(`Secret "${name}" not found: no file at ${dir}/${name} and ${envVar} is not set`);
    }
    return value;
}

/** Every secret the app knows about: its Docker secret file name and env-var fallback. */
export const SECRET_SOURCES = {
    actualPassword: { name: "actual_password", envVar: "ACTUAL_PASSWORD" },
    actualEncryptionPassword: { name: "actual_encryption_password", envVar: "ACTUAL_ENCRYPTION_PASSWORD" },
    simpliiCard: { name: "simplii_card", envVar: "SIMPLII_CARD" },
    simpliiPassword: { name: "simplii_password", envVar: "SIMPLII_PASSWORD" },
    apiKey: { name: "api_key", envVar: "API_KEY" },
} as const;

export type SecretKey = keyof typeof SECRET_SOURCES;

/**
 * All secrets, loaded once at startup.
 * - `actualPassword` is needed by every command, so it is required here.
 * - The rest may be undefined here and required where they are used, with `requireSecret`:
 *   `apiKey` by the Control API server, `simpliiCard`/`simpliiPassword` by automated
 *   sign-in (phase 2), `actualEncryptionPassword` only for end-to-end encrypted budgets.
 */
export interface Secrets {
    actualPassword: string;
    actualEncryptionPassword: string | undefined;
    simpliiCard: string | undefined;
    simpliiPassword: string | undefined;
    apiKey: string | undefined;
}

export function loadSecrets(dir = DEFAULT_SECRETS_DIR): Secrets {
    const read = (key: SecretKey) =>
        readOptionalSecret(SECRET_SOURCES[key].name, SECRET_SOURCES[key].envVar, dir);

    const { name, envVar } = SECRET_SOURCES.actualPassword;
    return {
        actualPassword: readSecret(name, envVar, dir),
        actualEncryptionPassword: read("actualEncryptionPassword"),
        simpliiCard: read("simpliiCard"),
        simpliiPassword: read("simpliiPassword"),
        apiKey: read("apiKey"),
    };
}

/**
 * Returns an optional secret where a feature needs it, or throws naming the
 * secret file and env var to set. Example: `requireSecret(secrets, "apiKey")`.
 */
export function requireSecret(secrets: Secrets, key: SecretKey): string {
    const value = secrets[key];
    if (value === undefined) {
        const { name, envVar } = SECRET_SOURCES[key];
        throw new Error(`Secret "${name}" is required for this command: create the secret file "${name}" or set ${envVar}`);
    }
    return value;
}
