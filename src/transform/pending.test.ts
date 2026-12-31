import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SimpliiTransactionsResponseSchema } from "../shared/simplii-schemas.js";
import { contentIds } from "./content-id.js";
import { importedIds } from "./imported-id.js";
import { skipPending } from "./pending.js";
import { sampleRow as row } from "./sample-row.js";
import { toActualCore } from "./transaction.js";

describe("skipPending", () => {
    it("leaves out pending rows and counts them, keeping the order of the rest", () => {
        const a = row({ debit: 1 });
        const b = row({ debit: 2, pendingIndicator: true, postedDate: null });
        const c = row({ debit: 3 });
        const d = row({ debit: 4, pendingIndicator: true });
        expect(skipPending([a, b, c, d])).toEqual({ posted: [a, c], pendingSkipped: 2 });
    });

    it("keeps every row when none is pending", () => {
        const rows = [row(), row({ debit: 1 })];
        expect(skipPending(rows)).toEqual({ posted: rows, pendingSkipped: 0 });
        expect(skipPending([])).toEqual({ posted: [], pendingSkipped: 0 });
    });

    it("doesn't skip a posted-looking row without a postedDate: the transform refuses it instead", () => {
        const odd = row({ postedDate: null });
        const { posted } = skipPending([odd]);
        expect(posted).toEqual([odd]);
        expect(() => toActualCore(posted[0]!)).toThrow(/pending/);
    });
});

describe("skipPending on a sample Visa page with a pending row", () => {
    const samples = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "fixtures", "simplii-samples.json"), "utf8")) as {
        transactions: Record<string, { subCategory: string | null; transactions: unknown[] | null }>;
    };
    const visa = Object.values(samples.transactions).find((entry) => entry.subCategory === "CREDIT_CARD" && entry.transactions?.length);
    const page = SimpliiTransactionsResponseSchema.parse({ transactions: visa!.transactions, meta: { hasNext: false } }).transactions;
    // The samples hold no pending row: make one the way #32 expects it to look (no postedDate, maybe no fitId).
    const pending = { ...page[0]!, pendingIndicator: true, postedDate: null, fitId: null };
    const withPending = [...page.slice(0, 2), pending, ...page.slice(2)];

    it("skips the pending row, so the rest transform and get ids", () => {
        const { posted, pendingSkipped } = skipPending(withPending);
        expect(pendingSkipped).toBe(1);
        expect(posted).toEqual(page);
        expect(() => posted.map(toActualCore)).not.toThrow();
        expect(new Set(importedIds({ last4: "0005", subCategory: "CREDIT_CARD" }, posted)).size).toBe(page.length);
    });

    it("would stop the import if the pending row weren't skipped", () => {
        expect(() => importedIds({ last4: "0005", subCategory: "CREDIT_CARD" }, withPending)).toThrow(/no fitId/);
        expect(() => contentIds(withPending.filter((t) => !t.fitId))).toThrow(/pending/);
    });
});
