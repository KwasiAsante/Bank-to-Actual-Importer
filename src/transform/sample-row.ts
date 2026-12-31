/**
 * Tests only: one chequing row as the importer receives it, made up but in Simplii's
 * shape, with any field replaced.
 */
import type { ImportTransaction } from "../shared/simplii-schemas.js";

export const sampleRow = (over: Partial<ImportTransaction> = {}): ImportTransaction => ({
    id: "693331237",
    fitId: null,
    date: "2026-12-03T00:00:00-05:00",
    postedDate: "2026-12-03T00:00:00-05:00",
    debit: 30.75,
    credit: null,
    runningBalance: 9768.72,
    transactionDescription: "POS PURCHASE TIM HORTONS 7625",
    descriptionLine1: "POS PURCHASE",
    descriptionLine2: "TIM HORTONS 7625",
    descriptionLine3: null,
    transactionType: "POS",
    pendingIndicator: false,
    ...over,
});
