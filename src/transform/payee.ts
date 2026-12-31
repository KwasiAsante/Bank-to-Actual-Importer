/**
 * `payee_name` and `notes` for Actual (#27; spec: Data formats → JSON transaction record).
 *
 * Simplii's line 1 is either the payee (the Visa: the merchant; cheques, deposits, bill
 * payments, interest) or a generic type such as `POS PURCHASE`, with the payee on line 2
 * (chequing debit-card purchases and refunds, Interac e-Transfers). The Visa's line 2 is
 * other text (not the payee), so line 1 wins there. A blank line comes as `" "` on deposit
 * accounts and `""` on the Visa. So:
 * - `payee_name` = line 2 when line 1 is in GENERIC_LINE1 and line 2 isn't blank, else
 *   line 1, else line 2, else nothing;
 * - `notes` = `transactionDescription`, the full text, or nothing when it is blank.
 * Every text is trimmed.
 *
 * Pure: no I/O.
 */
import type { ImportTransaction } from "../shared/simplii-schemas.js";

/**
 * Line-1 texts that name a kind of transaction, not who it was with; line 2 then holds the
 * merchant or the person. Found on the owner's chequing account, Oct 2 to Dec 31, 2026,
 * with the dev "List description types" button: each repeats across rows with different
 * line 2s. Compared after trimming, ignoring case. Add new ones here when they show up as
 * payees in Actual.
 */
export const GENERIC_LINE1: readonly string[] = ["POS PURCHASE", "POS REFUND", "INTERAC E-TRANSFER RECEIVE", "INTERAC E-TRANSFER SEND"];

const GENERIC = new Set(GENERIC_LINE1.map((text) => text.toUpperCase()));

/** The transaction fields this step reads. */
export type PayeeFields = Pick<ImportTransaction, "transactionDescription" | "descriptionLine1" | "descriptionLine2">;

/** What this step adds; a key is left out when there is nothing to put in it. */
export interface PayeeAndNotes {
    payee_name?: string;
    notes?: string;
}

const text = (value: string | null | undefined) => (value ?? "").trim();

/** True when line 1 names a kind of transaction (see GENERIC_LINE1). */
export function isGenericLine1(line1: string | null | undefined): boolean {
    return GENERIC.has(text(line1).toUpperCase());
}

export function toPayeeAndNotes(t: PayeeFields): PayeeAndNotes {
    const line1 = text(t.descriptionLine1);
    const line2 = text(t.descriptionLine2);
    const payee = isGenericLine1(line1) && line2 ? line2 : line1 || line2;
    const notes = text(t.transactionDescription);
    return { ...(payee && { payee_name: payee }), ...(notes && { notes }) };
}
