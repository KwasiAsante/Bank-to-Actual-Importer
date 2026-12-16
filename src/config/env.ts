import { z } from "zod";

/**
 * Treats an unset or blank env var as missing, so `.default()` applies.
 * Needed because `KEY=` in a .env file sets the var to "" (not undefined),
 * zod's `.default()` only applies to undefined, and `z.coerce.number()`
 * would turn "" into 0.
 */
function optionalBlank<T extends z.ZodType>(schema: T) {
    return z.preprocess(
        (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
        schema,
    );
}

const required = (what: string) => z.string({ error: `is required (${what})` }).trim().min(1);

/** Pino's level names: https://github.com/pinojs/pino/blob/main/docs/api.md#level-string */
export const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;

export const EnvSchema = z.object({
    // Actual Budget
    ACTUAL_SERVER_URL: optionalBlank(
        z.url({ protocol: /^https?$/, error: "must be an http(s) URL, e.g. http://actual:5006" }),
    ),
    ACTUAL_SYNC_ID: optionalBlank(required("Sync ID from Actual's Settings → Show advanced settings")),
    ACTUAL_DATA_DIR: optionalBlank(z.string().default("./actual-data")),

    // Files and folders
    CONFIG_PATH: optionalBlank(z.string().default("./config.yml")),
    BROWSER_PROFILE_DIR: optionalBlank(z.string().default("./browser-profile")),
    STATE_DIR: optionalBlank(z.string().default("./state")),

    // Control API: loopback by default; set HOST to a LAN/Tailscale address (or 0.0.0.0 in Docker) to expose it.
    HOST: optionalBlank(z.string().default("127.0.0.1")),
    PORT: optionalBlank(
        z.coerce
            .number({ error: "must be a whole number from 1 to 65535" })
            .int({ error: "must be a whole number from 1 to 65535" })
            .min(1, { error: "must be a whole number from 1 to 65535" })
            .max(65535, { error: "must be a whole number from 1 to 65535" })
            .default(3000),
    ),

    // Logging
    LOG_LEVEL: optionalBlank(z.enum(LOG_LEVELS).default("info")),
});

export type Env = z.infer<typeof EnvSchema>;

/**
 * Validates environment variables and returns typed values with defaults applied.
 * Unknown variables are ignored. All problems are reported in one error.
 * Error messages name the variables, never their values.
 */
export function parseEnv(env: NodeJS.ProcessEnv): Env {
    const result = EnvSchema.safeParse(env);
    if (!result.success) {
        throw new Error(`Invalid environment variables:\n${z.prettifyError(result.error)}`);
    }
    return result.data;
}

export function loadEnv(): Env {
    return parseEnv(process.env);
}
