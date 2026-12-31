import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SimpliiTransactionsResponseSchema } from "../shared/simplii-schemas.js";
import { GENERIC_LINE1, isGenericLine1, toPayeeAndNotes } from "./payee.js";
import { sampleRow as row } from "./sample-row.js";

describe("toPayeeAndNotes", () => {
    it("takes the payee from line 2 when line 1 is a generic type", () => {
        expect(toPayeeAndNotes(row())).toEqual({ payee_name: "TIM HORTONS 7625", notes: "POS PURCHASE TIM HORTONS 7625" });
    });

    it.each([
        ["POS REFUND", "SHOPPERS DRUG MART"],
        ["INTERAC E-TRANSFER RECEIVE", "JANE DOE"],
        ["INTERAC E-TRANSFER SEND", "JOHN SMITH"],
    ])("takes line 2 after %s", (line1, line2) => {
        expect(toPayeeAndNotes(row({ descriptionLine1: line1, descriptionLine2: line2 })).payee_name).toBe(line2);
    });

    it("takes line 1 for a cheque or bill payment, whose line 2 is blank", () => {
        expect(toPayeeAndNotes(row({ descriptionLine1: "HYDRO ONE", descriptionLine2: " ", descriptionLine3: " " })).payee_name).toBe("HYDRO ONE");
    });

    it("takes the payee from line 1 otherwise (the Visa: the merchant)", () => {
        expect(toPayeeAndNotes(row({ descriptionLine1: "AMAZON.CA", descriptionLine2: "WWW.AMAZON.CA", transactionDescription: "AMAZON.CA WWW.AMAZON.CA" }))).toEqual({
            payee_name: "AMAZON.CA",
            notes: "AMAZON.CA WWW.AMAZON.CA",
        });
    });

    it("keeps line 1 when line 1 is generic but line 2 is blank", () => {
        expect(toPayeeAndNotes(row({ descriptionLine2: " " })).payee_name).toBe("POS PURCHASE");
        expect(toPayeeAndNotes(row({ descriptionLine2: "" })).payee_name).toBe("POS PURCHASE");
        expect(toPayeeAndNotes(row({ descriptionLine2: null })).payee_name).toBe("POS PURCHASE");
    });

    it("falls back to line 2 when line 1 is blank", () => {
        expect(toPayeeAndNotes(row({ descriptionLine1: " ", descriptionLine2: "HYDRO ONE" })).payee_name).toBe("HYDRO ONE");
    });

    it("trims, and matches generic types ignoring case", () => {
        expect(toPayeeAndNotes(row({ descriptionLine1: "  pos purchase ", descriptionLine2: "  TIM HORTONS 7625  ", transactionDescription: "  full text  " }))).toEqual({
            payee_name: "TIM HORTONS 7625",
            notes: "full text",
        });
    });

    it("leaves out a payee or notes that would be blank", () => {
        expect(toPayeeAndNotes(row({ descriptionLine1: null, descriptionLine2: undefined, transactionDescription: " " }))).toEqual({});
        expect(toPayeeAndNotes(row({ transactionDescription: null }))).toEqual({ payee_name: "TIM HORTONS 7625" });
    });

    it("never reads line 3", () => {
        expect(toPayeeAndNotes(row({ descriptionLine3: "TORONTO ON" }))).toEqual(toPayeeAndNotes(row()));
    });
});

describe("GENERIC_LINE1", () => {
    it("holds upper-case, trimmed texts with no duplicates", () => {
        for (const text of GENERIC_LINE1) expect(text).toBe(text.trim().toUpperCase());
        expect(new Set(GENERIC_LINE1).size).toBe(GENERIC_LINE1.length);
        expect(isGenericLine1("POS PURCHASE")).toBe(true);
        expect(isGenericLine1("TIM HORTONS")).toBe(false);
        expect(isGenericLine1(null)).toBe(false);
    });
});

describe("toPayeeAndNotes on the masked samples", () => {
    const samples = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "fixtures", "simplii-samples.json"), "utf8")) as {
        transactions: Record<string, { transactions: unknown[] | null; meta?: unknown }>;
    };
    const rows = Object.values(samples.transactions)
        .filter((entry) => entry.transactions !== null)
        .flatMap((entry) => SimpliiTransactionsResponseSchema.parse({ transactions: entry.transactions, meta: entry.meta ?? { hasNext: false } }).transactions);

    it("gives every sample row a payee and notes", () => {
        expect(rows.length).toBeGreaterThan(0);
        for (const t of rows) {
            const { payee_name, notes } = toPayeeAndNotes(t);
            expect(payee_name).toBeTruthy();
            expect(notes).toBeTruthy();
        }
    });
});
