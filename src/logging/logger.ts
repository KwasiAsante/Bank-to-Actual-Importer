import { pino, stdSerializers, type DestinationStream, type Logger } from "pino";
import type { Env } from "../config/env.js";
import { sanitizeLogLine } from "./mask.js";

export type { Logger } from "pino";

export interface LoggerOptions {
    level: Env["LOG_LEVEL"];
    /** Where log lines go. Defaults to stdout; tests pass a capturing stream. */
    destination?: DestinationStream;
}

/**
 * Structured JSON logger. Every line passes through `sanitizeLogLine` before it is
 * written, so secrets and card/account numbers are masked wherever they appear.
 */
export function createLogger({ level, destination }: LoggerOptions): Logger {
    const options = {
        level,
        // Serialize Error objects under both common keys (pino's default covers only `err`).
        serializers: { err: stdSerializers.err, error: stdSerializers.err },
        hooks: { streamWrite: sanitizeLogLine },
    };
    return destination ? pino(options, destination) : pino(options);
}
