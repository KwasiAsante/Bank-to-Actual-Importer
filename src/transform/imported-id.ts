/**
 * Builds `imported_id`, the key Actual uses to skip a transaction it already has
 * (#28; spec: Which ID is stable → Decision):
 *
 * - a row with a `fitId` (the Visa): `simplii:<last4>:<fitId>`;
 * - a row without one (chequing, savings, line of credit): `simplii:<last4>:<hash>#<n>`,
 *   the content id from content-id.ts.
 *
 * Simplii's row `id` is never read: the Visa's is a row index, and the others change
 * from one session to the next (#31). The input type leaves it out, so it can't be.
 *
 * Pure: no clock, no time zone, no I/O.
 */
import { type ContentFields, contentIds } from "./content-id.js";

/** Simplii's `categorization.subCategory` for a credit card. */
export const CREDIT_CARD = "CREDIT_CARD";

/** The account fields the builder reads. */
export interface IdAccount {
    /** Last 4 digits of the account number. */
    last4: string;
    /** Simplii's `categorization.subCategory`: CHEQUING, SAVINGS, CREDIT_CARD… */
    subCategory: string;
}

/** The transaction fields the builder reads: the content id's, and `fitId`. Never `id`. */
export type IdFields = ContentFields & { fitId?: string | null | undefined };

/** No `imported_id` can be built safely: the account's import stops. */
export class ImportedIdError extends Error {
    override readonly name = "ImportedIdError";
}

/**
 * The `imported_id` of each row, in the order given. Give it one account's whole fetch
 * (posted rows only): the content ids are numbered over the whole set.
 * @throws ImportedIdError when `last4` isn't 4 digits, a credit card's row has no `fitId`
 *   (falling back to a content id would import the card's history again), or two rows
 *   get the same id. The message names rows by position, never by value.
 */
export function importedIds(account: IdAccount, transactions: readonly IdFields[]): string[] {
    if (!/^\d{4}$/.test(account.last4)) throw new ImportedIdError("account last4 must be exactly 4 digits");
    const prefix = `simplii:${account.last4}:`;
    const isCard = account.subCategory === CREDIT_CARD;

    const withoutFitId: number[] = [];
    transactions.forEach((t, i) => {
        if (t.fitId) return;
        if (isCard) throw new ImportedIdError(`account ${account.last4} is a credit card, but row ${i + 1} has no fitId`);
        withoutFitId.push(i);
    });

    const content = contentIds(withoutFitId.map((i) => transactions[i]!));
    const ids = transactions.map((t) => (t.fitId ? prefix + t.fitId : ""));
    withoutFitId.forEach((row, k) => {
        ids[row] = prefix + content[k]!;
    });

    const seen = new Map<string, number>();
    ids.forEach((id, i) => {
        const first = seen.get(id);
        if (first !== undefined) throw new ImportedIdError(`account ${account.last4}: rows ${first + 1} and ${i + 1} get the same imported_id`);
        seen.set(id, i);
    });
    return ids;
}
