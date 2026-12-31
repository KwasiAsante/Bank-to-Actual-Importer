import { describe, expect, it } from "vitest";
import { describeCheck, type PendingCheck, toPendingRow } from "./pending-check.js";

const posted = {
    id: "3",
    fitId: "202633406877590",
    date: "2026-12-29T00:00:00-05:00",
    postedDate: "2026-12-30T00:00:00-05:00",
    debit: 12.34,
    credit: null,
    transactionDescription: "COFFEE",
    descriptionLine1: "COFFEE",
    descriptionLine2: "TORONTO ON",
    descriptionLine3: "",
    transactionType: "0012",
    pendingIndicator: false,
    creditCardNumber: "4500000000001234",
};

const check = (takenAt: number, rows: unknown[]): PendingCheck => ({ takenAt, range: { from: "2026-12-21", to: "2026-12-31" }, rows: rows.map(toPendingRow) });

describe("toPendingRow", () => {
    it("keeps the fields #32 asks about, and never the card number", () => {
        const row = toPendingRow(posted);
        expect(row).toMatchObject({ id: "3", fitId: "202633406877590", postedDate: "2026-12-30T00:00:00-05:00", pendingIndicator: false, cents: -1234, nullFields: ["credit"], schemaIssues: "" });
        expect(JSON.stringify(row)).not.toContain("4500000000001234");
    });

    it("records what is missing and where the schema would reject a pending row", () => {
        const row = toPendingRow({ ...posted, pendingIndicator: true, postedDate: null, fitId: null, date: undefined });
        expect(row.nullFields).toEqual(["fitId", "date", "postedDate", "credit"]);
        expect(row.schemaIssues).toContain("date");
    });

    it("copes with a row that isn't an object", () => {
        expect(toPendingRow(null)).toMatchObject({ id: null, cents: null });
    });
});

describe("describeCheck", () => {
    it("lists pending rows with ids masked", () => {
        const { label, lines } = describeCheck([check(1, [posted, { ...posted, id: "4", fitId: null, postedDate: null, pendingIndicator: true, debit: 5 }])]);
        expect(label).toBe("Pending: 1 now (check 1)");
        const text = lines.join("\n");
        expect(text).toContain("pending rows:");
        expect(text).toContain("-$5.00");
        expect(text).toContain("fitId ###########7590");
        expect(text).not.toContain("202633406877590");
    });

    it("follows a pending row into the next check by id, fitId and amount", () => {
        const pending = { ...posted, id: "9", fitId: null, postedDate: null, pendingIndicator: true, debit: 5 };
        const nowPosted = { ...posted, id: "4", fitId: "202633406877777", pendingIndicator: false, debit: 5 };
        const text = describeCheck([check(1, [pending]), check(2, [posted, nowPosted])]).lines.join("\n");
        expect(text).toContain("since check 1");
        expect(text).toContain("same id now: none");
        expect(text).toContain("same fitId now: (had none)");
        expect(text).toMatch(/same amount now: -\$5\.00 .*pending false .*fitId ###########7777/);
    });

    it("shows what the importer's call returned, when recorded", () => {
        const withCall = { ...check(1, [posted]), importerCall: { rows: 1, pending: 0 } };
        expect(describeCheck([withCall]).lines[1]).toBe("the importer's call (no ccTransactionState): 1 rows, 0 pending");
    });

    it("says when the previous check had nothing pending", () => {
        expect(describeCheck([check(1, [posted]), check(2, [posted])]).lines.join("\n")).toContain("it had no pending rows");
    });
});
