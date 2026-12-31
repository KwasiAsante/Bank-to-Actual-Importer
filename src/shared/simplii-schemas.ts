/**
 * Schemas shared by the extension (bundled in) and the importer.
 *
 * 1. What Simplii's JSON API returns (accounts, transactions). Parsing keeps only the
 *    fields listed here and drops the rest, so `creditCardNumber` and other fields the
 *    tool doesn't need never make it past the parse.
 * 2. What the extension may send the importer in POST /imports: strict objects, so a
 *    body with any field outside the allow-list (for example `creditCardNumber`) is
 *    rejected (spec: Control API → Rules).
 *
 * Shapes follow the recon of Dec 13 and 16, 2026 (spec: Endpoints observed; Data formats
 * and transaction IDs). Where the recon did not record a field's type, the schema says so.
 *
 * Runs in Node and in the browser: no Node or DOM APIs here.
 */
import * as z from "zod";

// ── Simplii responses ─────────────────────────────────────────────────────────────

/** `2026-12-03T00:00:00-05:00`: a date-time with an offset, as Simplii sends it. */
const SimpliiDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{2}:?\d{2}|Z)$/, "expected a date-time like 2026-12-03T00:00:00-05:00");

/** A dollar amount (30.75) or null when the side doesn't apply. */
const Amount = z.number().finite().nullable();

/** Optional text that Simplii may send as null or leave out. */
const OptionalText = z.string().nullish();

export const SimpliiAccountSchema = z.object({
    /** Hashed id, used as `accountId` in the transactions call. */
    id: z.string().min(1),
    /** The account or card number. Never leaves the extension; only its last 4 digits do. */
    number: z.string().regex(/\d{4}$/, "expected an account number ending in 4 digits"),
    nickname: OptionalText,
    /** e.g. DOWNLOAD_TRANSACTIONS. */
    capabilities: z.array(z.string()),
    categorization: z.object({
        /** DEPOSIT, CREDIT, REGISTERED_INVESTMENT… */
        category: z.string(),
        /** CHEQUING, SAVINGS, CREDIT_CARD, PERSONAL_LINE_CREDIT… */
        subCategory: z.string(),
    }),
    /** Dollars; null for some accounts (seen in the Dec 18, 2026 fixture, #21). */
    balance: z.number().finite().nullable(),
    /** ACTIVE, DORMANT… A dormant account refuses the transactions call (422, code 0121). */
    status: z.string().optional(),
});

export const SimpliiAccountsResponseSchema = z.object({
    accounts: z.array(SimpliiAccountSchema),
});

export const SimpliiTransactionSchema = z.object({
    /** Row id. Stable for deposit accounts; only the row index for the Visa. */
    id: z.string().min(1),
    /** Bank-issued id: set for the Visa, null for chequing. */
    fitId: z.string().min(1).nullish(),
    date: SimpliiDateTime,
    /** Null is allowed here: how pending transactions look is still open (#32). */
    postedDate: SimpliiDateTime.nullable(),
    debit: Amount,
    credit: Amount,
    runningBalance: Amount.optional(),
    transactionDescription: OptionalText,
    descriptionLine1: OptionalText,
    descriptionLine2: OptionalText,
    descriptionLine3: OptionalText,
    /** POS, XFR, PAY… */
    transactionType: OptionalText,
    pendingIndicator: z.boolean(),
});

export const SimpliiTransactionsResponseSchema = z.object({
    transactions: z.array(SimpliiTransactionSchema),
    meta: z.object({ hasNext: z.boolean() }),
});

export type SimpliiAccount = z.infer<typeof SimpliiAccountSchema>;
export type SimpliiTransaction = z.infer<typeof SimpliiTransactionSchema>;

// ── POST /imports body (extension → importer) ─────────────────────────────────────

/**
 * The only transaction fields that may leave the browser (spec: Data formats table).
 * Strict: any other field, such as `creditCardNumber`, makes the body invalid.
 */
export const ImportTransactionSchema = z.strictObject({
    id: SimpliiTransactionSchema.shape.id,
    fitId: SimpliiTransactionSchema.shape.fitId,
    date: SimpliiTransactionSchema.shape.date,
    postedDate: SimpliiTransactionSchema.shape.postedDate,
    debit: Amount,
    credit: Amount,
    runningBalance: Amount.optional(),
    transactionDescription: OptionalText,
    descriptionLine1: OptionalText,
    descriptionLine2: OptionalText,
    descriptionLine3: OptionalText,
    transactionType: OptionalText,
    pendingIndicator: z.boolean(),
});

/** The field names above, for code that copies a Simplii transaction into an import body. */
export const IMPORT_TRANSACTION_FIELDS = Object.keys(ImportTransactionSchema.shape) as (keyof z.infer<typeof ImportTransactionSchema>)[];

export const ImportAccountSchema = z.strictObject({
    /** Accounts are identified by their last 4 digits only. */
    last4: z.string().regex(/^\d{4}$/, "must be exactly 4 digits"),
    /**
     * Simplii's `categorization.subCategory` (CHEQUING, SAVINGS, CREDIT_CARD…). A credit
     * card's rows must all have a `fitId` for `imported_id` (#28).
     */
    subCategory: SimpliiAccountSchema.shape.categorization.shape.subCategory.min(1),
    /** Simplii's balance for the account, in dollars, for the balance check. */
    balance: z.number().finite(),
    transactions: z.array(ImportTransactionSchema),
});

export const ImportRequestSchema = z
    .strictObject({
        accounts: z.array(ImportAccountSchema).min(1),
        /** Match against Actual and change nothing. */
        dryRun: z.boolean().default(false),
    })
    .superRefine((body, ctx) => {
        const seen = new Set<string>();
        body.accounts.forEach((account, i) => {
            if (seen.has(account.last4)) {
                ctx.addIssue({ code: "custom", message: `account ${account.last4} appears twice`, path: ["accounts", i, "last4"] });
            }
            seen.add(account.last4);
        });
    });

export type ImportTransaction = z.infer<typeof ImportTransactionSchema>;
export type ImportAccount = z.infer<typeof ImportAccountSchema>;
export type ImportRequest = z.infer<typeof ImportRequestSchema>;

/**
 * A short, safe description of what failed: paths and expectations only, never the
 * values (which could be account numbers or amounts).
 */
export function describeIssues(error: z.ZodError, max = 5): string {
    const lines = error.issues.slice(0, max).map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
    const more = error.issues.length > max ? ` (+${error.issues.length - max} more)` : "";
    return lines.join("; ") + more;
}
