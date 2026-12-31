/**
 * One account's transactions from POST /imports, made into Actual import transactions
 * (spec: Core logic step 8). The steps, in order:
 *
 * 1. skip pending rows, counting them (pending.ts, #29);
 * 2. `imported_id` for every posted row, over the account's whole fetch (imported-id.ts, #28);
 * 3. `date`, `amount`, `cleared` (transaction.ts, #26);
 * 4. `payee_name`, `notes` (payee.ts, #27).
 *
 * Any row that can't be transformed stops the whole account: nothing partial is returned.
 *
 * Pure: no clock, no time zone, no I/O.
 */
import type { ImportAccount } from "../shared/simplii-schemas.js";
import { importedIds } from "./imported-id.js";
import { type PayeeAndNotes, toPayeeAndNotes } from "./payee.js";
import { skipPending } from "./pending.js";
import { type ActualCore, toActualCore } from "./transaction.js";

/** What goes to `importTransactions`: named and typed as in Actual's `ImportTransactionEntity`. */
export type ActualTransaction = ActualCore & PayeeAndNotes & { imported_id: string };

export interface TransformedAccount {
    transactions: ActualTransaction[];
    /** Pending rows left out, for the run report. */
    pendingSkipped: number;
}

/**
 * @throws ImportedIdError (a credit card's row without a `fitId`, duplicate ids) or
 *   RangeError (a posted row without a `postedDate`, an unusable amount).
 */
export function transformAccount(account: Pick<ImportAccount, "last4" | "subCategory" | "transactions">): TransformedAccount {
    const { posted, pendingSkipped } = skipPending(account.transactions);
    const ids = importedIds(account, posted);
    const transactions = posted.map((t, i) => ({ ...toActualCore(t), ...toPayeeAndNotes(t), imported_id: ids[i]! }));
    return { transactions, pendingSkipped };
}
