/**
 * The content-based part of `imported_id` for transactions without a `fitId` (chequing,
 * savings, line of credit): `<hash>#<n>` (#101; spec: Which ID is stable).
 *
 * Simplii's row `id` for those accounts changes from one session to the next (#31), so
 * the id is built from what the transaction is: its posted day, its amount and its
 * descriptions. `n` tells apart identical transactions on the same day.
 *
 * Left out on purpose:
 * - the running balance: a late transaction with an earlier date shifts the running
 *   balance of every row after it, which would change their ids and import them again;
 * - the row `id` and the row's position in a page.
 *
 * Pure: no clock, no time zone, no I/O.
 */
import { createHash } from "node:crypto";
import type { ImportTransaction } from "../shared/simplii-schemas.js";

/** The fields the content id reads. */
export type ContentFields = Pick<ImportTransaction, "postedDate" | "debit" | "credit" | "transactionDescription" | "descriptionLine1" | "descriptionLine2" | "descriptionLine3">;

/** Hex characters kept from the SHA-256 digest: 64 bits. */
export const HASH_LENGTH = 16;

/**
 * The bank's posted day, `YYYY-MM-DD`, read from the text Simplii sends
 * (`2026-12-03T00:00:00-05:00` → `2026-12-03`). Not converted to another time zone, so
 * the machine's time zone can't change it.
 * @throws RangeError when there is no posted date (a pending row: skip those first, #29).
 */
export function postedDay(t: Pick<ContentFields, "postedDate">): string {
    if (!t.postedDate) throw new RangeError("a transaction without a posted date (pending) has no content id");
    return t.postedDate.slice(0, 10);
}

/** credit − debit in whole cents; a missing side counts as 0. */
export function amountCents(t: Pick<ContentFields, "debit" | "credit">): number {
    return Math.round((t.credit ?? 0) * 100) - Math.round((t.debit ?? 0) * 100);
}

const text = (value: string | null | undefined) => (value ?? "").trim();

/**
 * SHA-256 of `JSON.stringify([day, cents, transactionDescription, descriptionLine1,
 * descriptionLine2, descriptionLine3])`, descriptions trimmed and null as "", as the first
 * HASH_LENGTH hex characters. JSON keeps the fields apart whatever they contain.
 */
export function contentHash(t: ContentFields): string {
    const input = JSON.stringify([postedDay(t), amountCents(t), text(t.transactionDescription), text(t.descriptionLine1), text(t.descriptionLine2), text(t.descriptionLine3)]);
    return createHash("sha256").update(input, "utf8").digest("hex").slice(0, HASH_LENGTH);
}

/**
 * `<hash>#<n>` for each row, in the order given. `n` counts 0, 1, 2… across rows with the
 * same hash (the hash includes the day), in the order Simplii returned them. Identical rows
 * are interchangeable, so which one gets `#0` doesn't matter.
 *
 * Give it one account's whole fetch: every row of every day in it. Numbering a day in two
 * parts would give two rows `#0`.
 */
export function contentIds(transactions: readonly ContentFields[]): string[] {
    const seen = new Map<string, number>();
    return transactions.map((t) => {
        const hash = contentHash(t);
        const n = seen.get(hash) ?? 0;
        seen.set(hash, n + 1);
        return `${hash}#${n}`;
    });
}
