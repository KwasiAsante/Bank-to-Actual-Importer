/**
 * Skips pending transactions before import (v1, #29; spec: Data formats → JSON
 * transaction record). A pending row isn't final: its amount, date or description can
 * still change, and whether a Visa row keeps its `fitId` when it posts is still open (#32).
 * It is imported in a later round, once Simplii shows it as posted, as long as that is
 * within the next window's 7-day overlap; #32 checks how long a pending Visa row takes.
 *
 * Pending means `pendingIndicator: true`. A row that isn't pending but has no
 * `postedDate` is not skipped here: the transform refuses it, so a change in how Simplii
 * sends rows stops the import instead of losing transactions quietly.
 *
 * Pure: no I/O.
 */
import type { ImportTransaction } from "../shared/simplii-schemas.js";

export interface PostedRows<T> {
    /** The rows to import, in the order given. */
    posted: T[];
    /** How many pending rows were left out, for the run report ("N pending skipped"). */
    pendingSkipped: number;
}

export function skipPending<T extends Pick<ImportTransaction, "pendingIndicator">>(rows: readonly T[]): PostedRows<T> {
    const posted = rows.filter((row) => !row.pendingIndicator);
    return { posted, pendingSkipped: rows.length - posted.length };
}
