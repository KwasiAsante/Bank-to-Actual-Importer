// Whole sample pages through the transform (#30): every downloadable account in the
// masked samples (fixtures/, #21), as the importer would receive it in POST /imports.
// Offline: reads only the fixture file.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { IMPORT_TRANSACTION_FIELDS, ImportAccountSchema, SimpliiTransactionsResponseSchema } from "../shared/simplii-schemas.js";
import { CREDIT_CARD } from "./imported-id.js";
import { sampleRow } from "./sample-row.js";
import { transformAccount } from "./transform.js";

interface SampleEntry {
    category: string | null;
    subCategory: string | null;
    transactions: unknown[] | null;
    meta?: unknown;
}
const samples = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "fixtures", "simplii-samples.json"), "utf8")) as { transactions: Record<string, SampleEntry> };

/** A sample page as the importer gets it: Simplii's schema, then only the allowed fields, then the POST /imports account schema. */
function asImportAccount(entry: SampleEntry, last4: string) {
    const page = SimpliiTransactionsResponseSchema.parse({ transactions: entry.transactions ?? [], meta: entry.meta ?? { hasNext: false } }).transactions;
    const transactions = page.map((t) => Object.fromEntries(IMPORT_TRANSACTION_FIELDS.filter((field) => t[field] !== undefined).map((field) => [field, t[field]])));
    return ImportAccountSchema.parse({ last4, subCategory: entry.subCategory, balance: 0, transactions });
}

const accounts = Object.entries(samples.transactions).map(([name, entry], i) => ({
    name,
    kind: `${entry.category}/${entry.subCategory}`,
    account: asImportAccount(entry, String(i + 1).padStart(4, "0")),
}));

describe("the samples", () => {
    it.each(["DEPOSIT/CHEQUING", "DEPOSIT/SAVINGS", "REGISTERED_INVESTMENT/SAVINGS", "CREDIT/CREDIT_CARD"])("include a %s page with rows", (kind) => {
        expect(accounts.some((a) => a.kind === kind && a.account.transactions.length > 0)).toBe(true);
    });
});

describe.each(accounts)("$name ($kind) through the transform", ({ account }) => {
    const { transactions, pendingSkipped } = transformAccount(account);

    it("transforms every row (the samples hold no pending row)", () => {
        expect(pendingSkipped).toBe(0);
        expect(transactions).toHaveLength(account.transactions.length);
    });

    it("gives every row a unique imported_id with the account's prefix", () => {
        const ids = transactions.map((t) => t.imported_id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const id of ids) expect(id.startsWith(`simplii:${account.last4}:`)).toBe(true);
    });

    it("uses the fitId on the credit card, and the content id elsewhere", () => {
        for (const [i, t] of transactions.entries()) {
            const source = account.transactions[i]!;
            if (account.subCategory === CREDIT_CARD) expect(t.imported_id).toBe(`simplii:${account.last4}:${source.fitId}`);
            else expect(t.imported_id).toMatch(new RegExp(`^simplii:${account.last4}:[0-9a-f]{16}#\\d+$`));
        }
    });

    it("gives a posted day, whole cents, cleared, a payee and notes", () => {
        for (const [i, t] of transactions.entries()) {
            const source = account.transactions[i]!;
            expect(t.date).toBe(source.postedDate!.slice(0, 10));
            expect(Number.isSafeInteger(t.amount)).toBe(true);
            expect(t.amount).toBe(Math.round((source.credit ?? 0) * 100) - Math.round((source.debit ?? 0) * 100));
            expect(t.cleared).toBe(true);
            expect(t.payee_name).toBeTruthy();
            expect(t.notes).toBeTruthy();
            expect(Object.keys(t).sort()).toEqual(["amount", "cleared", "date", "imported_id", "notes", "payee_name"]);
        }
    });

    it("gives the same output as last time (snapshot: a change here must be on purpose)", () => {
        expect(transactions).toMatchSnapshot();
    });
});

describe("transformAccount", () => {
    it("skips pending rows and counts them", () => {
        const result = transformAccount({ last4: "0001", subCategory: "CHEQUING", transactions: [sampleRow(), sampleRow({ pendingIndicator: true, postedDate: null })] });
        expect(result.pendingSkipped).toBe(1);
        expect(result.transactions).toHaveLength(1);
    });

    it("stops the whole account on a bad row: nothing partial", () => {
        expect(() => transformAccount({ last4: "0005", subCategory: CREDIT_CARD, transactions: [sampleRow({ fitId: "1" }), sampleRow()] })).toThrow(/no fitId/);
        expect(() => transformAccount({ last4: "0001", subCategory: "CHEQUING", transactions: [sampleRow(), sampleRow({ postedDate: null })] })).toThrow(/pending/);
    });

    it("maps a sample row to Actual's fields", () => {
        expect(transformAccount({ last4: "0001", subCategory: "CHEQUING", transactions: [sampleRow()] }).transactions[0]).toEqual({
            date: "2026-12-03",
            amount: -3075,
            cleared: true,
            payee_name: "TIM HORTONS 7625",
            notes: "POS PURCHASE TIM HORTONS 7625",
            imported_id: expect.stringMatching(/^simplii:0001:[0-9a-f]{16}#0$/),
        });
    });
});
