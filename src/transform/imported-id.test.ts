import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type ImportTransaction, SimpliiTransactionsResponseSchema } from "../shared/simplii-schemas.js";
import { contentHash } from "./content-id.js";
import { CREDIT_CARD, importedIds, ImportedIdError } from "./imported-id.js";

const row = (over: Partial<ImportTransaction> = {}): ImportTransaction => ({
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

const chequing = { last4: "7993", subCategory: "CHEQUING" };
const visa = { last4: "1234", subCategory: CREDIT_CARD };

describe("importedIds", () => {
    it("uses the fitId when there is one", () => {
        expect(importedIds(visa, [row({ fitId: "202633406877590", id: "0" }), row({ fitId: "202633406877591", id: "1" })])).toEqual([
            "simplii:1234:202633406877590",
            "simplii:1234:202633406877591",
        ]);
    });

    it("uses the content id when there is no fitId", () => {
        const t = row();
        expect(importedIds(chequing, [t, { ...t }])).toEqual([`simplii:7993:${contentHash(t)}#0`, `simplii:7993:${contentHash(t)}#1`]);
    });

    it("treats an empty or missing fitId as none", () => {
        const t = row();
        expect(importedIds(chequing, [row({ fitId: undefined }), row({ fitId: "" })])).toEqual([`simplii:7993:${contentHash(t)}#0`, `simplii:7993:${contentHash(t)}#1`]);
    });

    it("never reads the row id", () => {
        const ids = (rowId: string) => importedIds(chequing, [row({ id: rowId }), row({ id: rowId, fitId: "42" })]);
        expect(ids("-830392344")).toEqual(ids("693331237"));
        const visaIds = (rowId: string) => importedIds(visa, [row({ id: rowId, fitId: "42" })]);
        expect(visaIds("0")).toEqual(visaIds("7"));
    });

    it("numbers content ids over the rows without a fitId only", () => {
        const t = row();
        expect(importedIds(chequing, [t, row({ fitId: "99" }), t])).toEqual([`simplii:7993:${contentHash(t)}#0`, "simplii:7993:99", `simplii:7993:${contentHash(t)}#1`]);
    });

    it("throws for a credit-card row without a fitId, naming the row but not its values", () => {
        const call = () => importedIds(visa, [row({ fitId: "1" }), row({ fitId: null })]);
        expect(call).toThrow(ImportedIdError);
        expect(call).toThrow("account 1234 is a credit card, but row 2 has no fitId");
    });

    it("throws when two rows get the same id", () => {
        const call = () => importedIds(visa, [row({ fitId: "5" }), row({ fitId: "6" }), row({ fitId: "5" })]);
        expect(call).toThrow(ImportedIdError);
        expect(call).toThrow("account 1234: rows 1 and 3 get the same imported_id");
    });

    it("refuses a last4 that isn't 4 digits", () => {
        expect(() => importedIds({ ...chequing, last4: "123" }, [])).toThrow(/4 digits/);
        expect(() => importedIds({ ...chequing, last4: "12345" }, [])).toThrow(ImportedIdError);
    });

    it("gives an empty list for no rows", () => {
        expect(importedIds(visa, [])).toEqual([]);
    });
});

describe("importedIds on the masked samples", () => {
    const samples = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "fixtures", "simplii-samples.json"), "utf8")) as {
        transactions: Record<string, { subCategory: string | null; transactions: unknown[] | null; meta?: unknown }>;
    };
    const accounts = Object.entries(samples.transactions)
        .filter(([, entry]) => entry.transactions !== null && entry.subCategory !== null)
        .map(([name, entry], i) => ({
            name,
            account: { last4: String(i).padStart(4, "0"), subCategory: entry.subCategory! },
            rows: SimpliiTransactionsResponseSchema.parse({ transactions: entry.transactions, meta: entry.meta ?? { hasNext: false } }).transactions.filter((t) => !t.pendingIndicator && t.postedDate),
        }));

    it("covers a credit card and an account without fitIds", () => {
        expect(accounts.some((a) => a.account.subCategory === CREDIT_CARD && a.rows.length > 0)).toBe(true);
        expect(accounts.some((a) => a.account.subCategory !== CREDIT_CARD && a.rows.length > 0)).toBe(true);
    });

    it.each(accounts)("$name: one unique id per posted row", ({ account, rows }) => {
        const ids = importedIds(account, rows);
        expect(new Set(ids).size).toBe(rows.length);
        for (const id of ids) expect(id.startsWith(`simplii:${account.last4}:`)).toBe(true);
    });
});
