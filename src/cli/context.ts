import { loadConfig } from "../config/load.js";
import type { Config } from "../config/schema.js";
import { parseEnv, type Env } from "../config/env.js";
import { DEFAULT_SECRETS_DIR, loadSecrets, type Secrets } from "../config/secrets.js";
import { createLogger, type Logger } from "../logging/logger.js";
import type { DestinationStream } from "pino";

/** Everything a command needs, loaded and validated once at startup. */
export interface AppContext {
    env: Env;
    config: Config;
    secrets: Secrets;
    logger: Logger;
}

export interface ContextSources {
    env: NodeJS.ProcessEnv;
    secretsDir?: string;
    /** Where log lines go; defaults to stdout. */
    logDestination?: DestinationStream;
}

/**
 * Loads env vars, config.yml and secrets, then creates the logger.
 * Throws an Error with a readable message (no stack needed, no secret values) if any step fails.
 */
export function loadContext({ env: rawEnv, secretsDir = DEFAULT_SECRETS_DIR, logDestination }: ContextSources): AppContext {
    const env = parseEnv(rawEnv);

    let config: Config;
    try {
        config = loadConfig(env.CONFIG_PATH);
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`Cannot load config file ${env.CONFIG_PATH} (set CONFIG_PATH to change it):\n${reason}`, {
            cause: error,
        });
    }

    const secrets = loadSecrets(secretsDir);
    const logger = createLogger(logDestination ? { level: env.LOG_LEVEL, destination: logDestination } : { level: env.LOG_LEVEL });
    return { env, config, secrets, logger };
}
