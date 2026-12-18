/**
 * Turns real Simplii replies into test fixtures that keep the *shape* of the data
 * (field names, types, nulls, nesting, which values repeat) but none of its content.
 * Runs in the browser, so the real values never leave it. Development builds only.
 *
 * Rules, by field name:
 * - Enum-like fields (category, transactionType, booleans, null…): kept.
 * - Card and account numbers: all but the last 4 replaced by "#", and the last 4 made up.
 * - Ids (id, accountId, fitId…): replaced by made-up values of the same length and
 *   character kinds; short ids (under 4 characters, e.g. the Visa's row index "0") kept.
 * - Dates: the date part replaced by a made-up date (2026-01-01 onwards, in order of first
 *   appearance); the time and offset kept, so the format is real.
 * - Other text (descriptions, nicknames, names, locations…): replaced by "TEXT n".
 * - Other numbers (amounts, balances): replaced by made-up amounts with the same sign and
 *   decimals; 0 stays 0.
 * The same real value always becomes the same made-up value, so links (an account's id
 * and a transaction's accountId) and repeats (the same merchant twice) survive.
 */

const KEEP_KEYS = new Set([
    "category",
    "subCategory",
    "taxPlan",
    "capabilities",
    "_type",
    "status",
    "currency",
    "legalEntity",
    "transactionType",
    "transactionTypeDescription",
    "paymentMethod",
    "countryCode",
    "merchantClass",
    "merchantClassCode",
    "merchantCategoryId",
    "swpRedemptionStatus",
    "_receivedCount",
    "windowDays",
    "httpStatus",
    "code",
]);

const NUMBER_KEYS = new Set(["number", "creditCardNumber", "cardNumber", "accountNumber"]);

const ID_KEYS = new Set(["id", "accountId", "fitId", "creditCardTransactionId", "customCategoryId", "transit", "transactionId"]);

const DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})/;

/** Long digit runs inside kept text are masked as well, just in case. */
function maskLongDigits(text: string): string {
    return text.replace(/\d{5,}/g, (digits) => "#".repeat(digits.length));
}

export class Sanitizer {
    readonly #maps = new Map<string, Map<string, string>>();
    readonly #numbers = new Map<number, number>();
    /** Every real number in the input, so a made-up amount never equals a real one by chance. */
    readonly #realNumbers = new Set<number>();
    /** Every real text value that was replaced, and the kind of field it came from, to check the output for leaks. */
    readonly #replaced = new Map<string, string>();

    /** Sanitizes a whole reply. Use this, not sanitize(), for anything that will be saved. */
    run(value: unknown): unknown {
        this.#collectNumbers(value);
        return this.sanitize(value);
    }

    sanitize(value: unknown, key = ""): unknown {
        if (value === null || typeof value === "boolean" || value === undefined) return value;
        if (Array.isArray(value)) return value.map((item) => this.sanitize(item, key));
        if (typeof value === "object") {
            return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.sanitize(v, k)]));
        }
        if (typeof value === "number") return KEEP_KEYS.has(key) ? value : this.#number(value);
        if (typeof value !== "string") return null;

        if (value === "") return value;
        if (KEEP_KEYS.has(key)) return maskLongDigits(value);
        if (NUMBER_KEYS.has(key)) return this.#cardNumber(value);
        if (ID_KEYS.has(key)) return value.length < 4 ? value : this.#mapped("id", value, (n) => shapeLike(value, n));
        if (DATE_PREFIX.test(value)) return this.#date(value);
        return this.#mapped("text", value, (n) => `TEXT ${n}`);
    }

    /**
     * Throws if any replaced real text (5 characters or longer, so short values don't match
     * made-up ones by chance) appears in a field name or in a text field of `output`.
     * Fields kept on purpose (categories, types) are not checked. The error names the
     * field path and the kind of field the real value came from, never the value.
     * A last check before anything is saved.
     */
    assertNoLeaks(output: unknown): void {
        const originals = [...this.#replaced].filter(([original]) => original.length >= 5);
        const check = (text: string, path: string) => {
            const hit = originals.find(([original]) => text.includes(original));
            if (hit) {
                throw new Error(`Sanitizing failed: a real value (from a "${hit[1]}" field) is still in ${path || "(root)"}. Nothing was saved.`);
            }
        };
        const walk = (value: unknown, key: string, path: string): void => {
            if (typeof value === "string") {
                if (!KEEP_KEYS.has(key)) check(value, path);
            } else if (Array.isArray(value)) {
                value.forEach((item, i) => walk(item, key, `${path}[${i}]`));
            } else if (typeof value === "object" && value !== null) {
                for (const [k, v] of Object.entries(value)) {
                    check(k, `${path}{key}`);
                    walk(v, k, path ? `${path}.${k}` : k);
                }
            }
        };
        walk(output, "", "");
    }

    #collectNumbers(value: unknown): void {
        if (typeof value === "number") this.#realNumbers.add(value);
        else if (Array.isArray(value)) value.forEach((item) => this.#collectNumbers(item));
        else if (typeof value === "object" && value !== null) Object.values(value).forEach((v) => this.#collectNumbers(v));
    }

    #mapped(kind: string, original: string, make: (n: number) => string): string {
        let map = this.#maps.get(kind);
        if (!map) this.#maps.set(kind, (map = new Map()));
        let made = map.get(original);
        if (made === undefined) {
            made = make(map.size + 1);
            map.set(original, made);
        }
        this.#replaced.set(original, kind);
        return made;
    }

    #cardNumber(original: string): string {
        return this.#mapped("number", original, (n) => {
            const last4 = String(n).padStart(4, "0");
            return "#".repeat(Math.max(0, original.length - 4)) + last4;
        });
    }

    #date(original: string): string {
        const day = original.slice(0, 10);
        const made = this.#mapped("date", day, (n) => {
            const date = new Date(Date.UTC(2026, 0, 1) + (n - 1) * 86_400_000);
            return date.toISOString().slice(0, 10);
        });
        return made + original.slice(10);
    }

    #number(original: number): number {
        if (original === 0 || !Number.isFinite(original)) return original;
        let made = this.#numbers.get(original);
        if (made === undefined) {
            const decimals = Number.isInteger(original) ? 0 : 2;
            const used = new Set(this.#numbers.values());
            // Count up until the made-up amount is neither a real number in the input nor already used.
            for (let n = this.#numbers.size + 1; ; n++) {
                made = Number((Math.sign(original) * (n * 1.11 + 10)).toFixed(decimals));
                if (!this.#realNumbers.has(made) && !used.has(made)) break;
            }
            this.#numbers.set(original, made);
        }
        return made;
    }
}

/**
 * A made-up value shaped like `original`: digits stay digits, letters stay letters (same
 * case), other characters stay. The counter `n` goes into the last digit positions (or the
 * last letter positions when there are no digits), so different inputs stay different.
 */
export function shapeLike(original: string, n: number): string {
    const chars = [...original];
    const digitSlots = chars.flatMap((c, i) => (/\d/.test(c) ? [i] : []));
    const letterSlots = chars.flatMap((c, i) => (/[a-z]/i.test(c) ? [i] : []));
    const out = chars.map((c) => (/\d/.test(c) ? "0" : /[a-z]/.test(c) ? "x" : /[A-Z]/.test(c) ? "X" : c));

    const useDigits = digitSlots.length >= String(n).length || letterSlots.length === 0;
    if (useDigits) {
        const digits = String(n).padStart(digitSlots.length, "0").slice(-digitSlots.length);
        digitSlots.forEach((slot, i) => (out[slot] = digits[i] ?? "0"));
    } else {
        let rest = n;
        for (let i = letterSlots.length - 1; i >= 0 && rest > 0; i--) {
            const slot = letterSlots[i] as number;
            const letter = String.fromCharCode(97 + (rest % 26));
            out[slot] = /[A-Z]/.test(chars[slot] ?? "") ? letter.toUpperCase() : letter;
            rest = Math.floor(rest / 26);
        }
    }
    return out.join("");
}
