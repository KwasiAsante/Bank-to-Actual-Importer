/**
 * Masking rules for anything that reaches the logs (spec → Security rules):
 * card and account numbers keep only their last 4 digits, and tokens,
 * passwords and codes are never printed.
 */

export const REDACTED = "[Redacted]";

/** Keys whose values are removed entirely. Matched after normalising (see `normaliseKey`), by substring. */
const SECRET_KEY_PARTS = ["password", "passwd", "token", "secret", "authorization", "cookie", "apikey", "otvc"];

/** Keys whose values keep only their last 4 digits. Matched exactly after normalising. */
const LAST4_KEYS = new Set(["card", "cardnumber", "number", "accountnumber"]);

/**
 * Keys whose values are known not to be card or account numbers, so long digit runs
 * in them are left alone (a Visa `fitId` is 15 digits, `time` is 13).
 */
const NO_DIGIT_MASK_KEYS = new Set(["time", "pid", "id", "fitid", "importedid", "transactionid", "accountid", "runid"]);

/** `X-Auth-Token`, `x_auth_token` and `xAuthToken` all become `xauthtoken`. */
function normaliseKey(key: string): string {
    return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Keeps the last 4 digits: "4500123412341234" → "****1234". Fewer than 4 digits → "****". */
export function maskLast4(value: string): string {
    const digits = value.replace(/\D/g, "");
    return `****${digits.length >= 4 ? digits.slice(-4) : ""}`;
}

// 12–19 digits in a row (card numbers are 13–19; Simplii account numbers are 12, e.g. 000070667993),
// or a card written in groups of 4 with spaces or dashes. Dates like 2026-12-03 don't match.
const PLAIN_RUN = /(?<!\d)\d{12,19}(?!\d)/g;
const GROUPED_CARD = /(?<!\d)\d{4}([ -])\d{4}\1\d{4}\1\d{1,7}(?!\d)/g;

/** Masks card/account-number-like digit runs inside free text to their last 4 digits. */
export function maskDigitRuns(text: string): string {
    return text.replace(GROUPED_CARD, (match) => maskLast4(match)).replace(PLAIN_RUN, (match) => maskLast4(match));
}

/**
 * Returns a deep copy of `value` with the masking rules applied.
 * `key` is the property name the value was found under, if any.
 */
export function sanitize(value: unknown, key?: string): unknown {
    if (key !== undefined) {
        const k = normaliseKey(key);
        if (SECRET_KEY_PARTS.some((part) => k.includes(part))) {
            return value == null ? value : REDACTED;
        }
        if (LAST4_KEYS.has(k) && (typeof value === "string" || typeof value === "number")) {
            return maskLast4(String(value));
        }
        if (NO_DIGIT_MASK_KEYS.has(k) && (typeof value === "string" || typeof value === "number")) {
            return value;
        }
    }
    if (typeof value === "string") {
        return maskDigitRuns(value);
    }
    if (typeof value === "number" && Number.isInteger(value) && Math.abs(value) >= 1e11) {
        return maskLast4(String(value));
    }
    if (Array.isArray(value)) {
        return value.map((item) => sanitize(item));
    }
    if (value !== null && typeof value === "object") {
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sanitize(v, k)]));
    }
    return value;
}

/**
 * Sanitizes one serialized log line (pino's `hooks.streamWrite`). Working on the
 * finished line covers everything pino adds: messages, child bindings and errors.
 * If the line is not JSON, falls back to masking digit runs in the raw text.
 */
export function sanitizeLogLine(line: string): string {
    const trailing = line.endsWith("\n") ? "\n" : "";
    try {
        return JSON.stringify(sanitize(JSON.parse(line))) + trailing;
    } catch {
        return maskDigitRuns(line);
    }
}
