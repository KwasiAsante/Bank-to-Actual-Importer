/**
 * Maps a Simplii transaction to the core of an Actual import transaction: the date, the
 * amount and `cleared` (#26; spec: Data formats → JSON transaction record). Payee and
 * notes (#27) and `imported_id` (imported-id.ts) are added by their own steps.
 *
 * Pure: no clock, no time zone, no I/O.
 */
import type { ImportTransaction } from "../shared/simplii-schemas.js";

/** The fields this step fills, named and typed as in Actual's `ImportTransactionEntity`. */
export interface ActualCore {
    /** `YYYY-MM-DD`. */
    date: string;
    /** Integer cents: $120.30 is 12030, a debit is negative. */
    amount: number;
    /** Simplii only sends posted transactions here (pending are skipped, #29), so always true. */
    cleared: true;
}

/** The transaction fields this step reads. */
export type CoreFields = Pick<ImportTransaction, "postedDate" | "debit" | "credit">;

/**
 * The bank's posted day, `YYYY-MM-DD`, read from the text Simplii sends
 * (`2026-12-03T00:00:00-05:00` → `2026-12-03`). Never parsed into a Date or converted to
 * another time zone, so the machine's time zone can't change it. `postedDate`, not
 * `date`: the Visa's `date` can be a day earlier.
 * @throws RangeError when there is no posted date (a pending row: skip those first, #29).
 */
export function postedDay(t: Pick<CoreFields, "postedDate">): string {
    if (!t.postedDate) throw new RangeError("a transaction without a posted date (pending) can't be imported");
    return t.postedDate.slice(0, 10);
}

/** One side in whole cents. Rounding after × 100 removes float noise (19.99 × 100 = 1998.9999…). */
function cents(value: number | null | undefined): number {
    return Math.round((value ?? 0) * 100);
}

/**
 * credit − debit in whole cents; a missing side counts as 0.
 * @throws RangeError when the result isn't a safe integer (a huge or non-finite amount).
 */
export function amountCents(t: Pick<CoreFields, "debit" | "credit">): number {
    const amount = cents(t.credit) - cents(t.debit);
    if (!Number.isSafeInteger(amount)) throw new RangeError("a transaction's amount is not a usable number of cents");
    return amount;
}

/** `date`, `amount` and `cleared` for Actual. @throws RangeError as postedDay and amountCents do. */
export function toActualCore(t: CoreFields): ActualCore {
    return { date: postedDay(t), amount: amountCents(t), cleared: true };
}
