/**
 * Builds the POST /imports body: only the transaction fields in the spec's Data formats
 * table, and each account as its last 4 digits and balance (spec: Core logic step 7,
 * Security rules). `creditCardNumber`, full account numbers and the session token never
 * leave the browser.
 *
 * Three layers: fields are copied by name from the shared allow-list; known full numbers
 * in free text are masked to their last 4; and the finished body is checked with the
 * shared strict schema and scanned for any full number or the token. If a check fails,
 * nothing is built, and the error names the place, never the value.
 */
import {
    describeIssues,
    IMPORT_TRANSACTION_FIELDS,
    type ImportRequest,
    ImportRequestSchema,
    type ImportTransaction,
    type SimpliiTransaction,
} from "../../src/shared/simplii-schemas.js";
import type { MatchedAccount } from "./accounts.js";

/** Free-text fields, where a full account number could appear (e.g. in a transfer). */
const TEXT_FIELDS = ["transactionDescription", "descriptionLine1", "descriptionLine2", "descriptionLine3"] as const;

/** Fewer digits than this can't be a full account number (the last 4 are allowed). */
const MIN_SECRET_DIGITS = 5;

export class ImportBodyError extends Error {
    override name = "ImportBodyError";
}

export interface AccountTransactions {
    account: MatchedAccount;
    transactions: SimpliiTransaction[];
}

export interface Secrets {
    /** Every Simplii account number as the accounts call gave it (any format). */
    accountNumbers: readonly string[];
    /** The session token. */
    token: string;
}

/** The digit strings to keep out of the body, longest first so masking catches the whole number. */
function secretDigits(numbers: readonly string[]): string[] {
    const digits = numbers.map((number) => number.replace(/\D/g, "")).filter((d) => d.length >= MIN_SECRET_DIGITS);
    return [...new Set(digits)].sort((a, b) => b.length - a.length);
}

/** A number as people write it: digits, optionally split by spaces or dashes ("4500 1234 …"). */
const DIGIT_RUN = /\d(?:[\d -]*\d)?/g;

/** True when this run of digits holds one of the known full numbers. */
function holdsSecret(run: string, numbers: readonly string[]): boolean {
    const digits = run.replace(/\D/g, "");
    return numbers.some((number) => digits.includes(number));
}

/** Masks each digit run that holds a known full number to `#`s and the run's last 4 digits. */
function maskKnownNumbers(text: string, numbers: readonly string[]): string {
    return text.replace(DIGIT_RUN, (run) => {
        if (!holdsSecret(run, numbers)) return run;
        const digits = run.replace(/\D/g, "");
        return "#".repeat(digits.length - 4) + digits.slice(-4);
    });
}

/** Copies only the allowed fields; leaves out the ones Simplii didn't send. */
export function toImportTransaction(transaction: SimpliiTransaction, numbers: readonly string[] = []): ImportTransaction {
    const source = transaction as Record<string, unknown>;
    const copy: Record<string, unknown> = {};
    for (const field of IMPORT_TRANSACTION_FIELDS) {
        if (source[field] !== undefined) copy[field] = source[field];
    }
    for (const field of TEXT_FIELDS) {
        const value = copy[field];
        if (typeof value === "string") copy[field] = maskKnownNumbers(value, numbers);
    }
    return copy as ImportTransaction;
}

/** Every string in `value`, with its path, for the final scan. */
function* strings(value: unknown, path: string): Generator<[string, string]> {
    if (typeof value === "string") yield [path, value];
    else if (Array.isArray(value)) for (const [i, item] of value.entries()) yield* strings(item, `${path}.${i}`);
    else if (value !== null && typeof value === "object") for (const [key, item] of Object.entries(value)) yield* strings(item, `${path}.${key}`);
}

/**
 * Throws ImportBodyError if any string in `body` (keys excluded: they come from the
 * schema) holds the token or a full account number, digits only or split by spaces or dashes.
 */
export function assertNoSecrets(body: unknown, secrets: Secrets): void {
    const numbers = secretDigits(secrets.accountNumbers);
    for (const [path, text] of strings(body, "body")) {
        if (secrets.token.length > 0 && text.includes(secrets.token)) throw new ImportBodyError(`${path} holds the session token`);
        if ((text.match(DIGIT_RUN) ?? []).some((run) => holdsSecret(run, numbers))) throw new ImportBodyError(`${path} holds a full account number`);
    }
}

/**
 * The POST /imports body for these accounts.
 * @throws ImportBodyError when an account has no balance, the body breaks the shared
 *   schema, or a full account number or the token is found in it.
 */
export function buildImportRequest(items: readonly AccountTransactions[], secrets: Secrets, options: { dryRun?: boolean } = {}): ImportRequest {
    const numbers = secretDigits(secrets.accountNumbers);
    const body = {
        accounts: items.map(({ account, transactions }) => {
            if (account.balance === null) throw new ImportBodyError(`account ${account.last4} has no balance from Simplii`);
            return {
                last4: account.last4,
                subCategory: account.subCategory,
                balance: account.balance,
                transactions: transactions.map((transaction) => toImportTransaction(transaction, numbers)),
            };
        }),
        dryRun: options.dryRun ?? false,
    };

    const parsed = ImportRequestSchema.safeParse(body);
    if (!parsed.success) throw new ImportBodyError(`the import body breaks the shared schema (${describeIssues(parsed.error)})`);
    assertNoSecrets(parsed.data, secrets);
    return parsed.data;
}
