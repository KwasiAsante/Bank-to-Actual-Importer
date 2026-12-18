import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SimpliiTransactionsResponseSchema } from "../../src/shared/simplii-schemas.js";
import { type Query, type SimpliiClient, SimpliiForbiddenError, SimpliiResponseError } from "./simplii-client.js";
import { fetchTransactions, fetchWindow, isNoTransactions, MAX_PAGES, PAGE_SIZE, sameTransactions, splitWindows, transactionKey } from "./transactions.js";

// The masked capture of Dec 18, 2026 (fixtures/README.md): one reply per account.
const samples = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "fixtures", "simplii-samples.json"), "utf8")) as {
    transactions: Record<string, { transactions?: unknown[] | null; meta?: unknown }>;
};
const rows = Object.values(samples.transactions)
    .filter((entry) => Array.isArray(entry.transactions))
    .flatMap((entry) => entry.transactions as Record<string, unknown>[]);

const day = (row: Record<string, unknown>) => String(row.date).slice(0, 10);

/**
 * A fake Simplii: filters `all` by the query's date range (inclusive), sorts by date and
 * pages by `limit` and `offset`, as the real API does. Records every query.
 */
function fakeSimplii(all: Record<string, unknown>[], options: { pageSize?: number } = {}): SimpliiClient & { queries: Query[] } {
    const queries: Query[] = [];
    return {
        queries,
        async get(path, query = {}) {
            queries.push(query);
            const from = String(query.fromDate);
            const to = String(query.toDate);
            const limit = options.pageSize ?? Number(query.limit);
            const offset = Number(query.offset);
            const inRange = all.filter((row) => day(row) >= from && day(row) <= to).sort((a, b) => day(a).localeCompare(day(b)));
            if (inRange.length === 0) throw new SimpliiResponseError("Simplii GET: 422 (0121)", 422, "0121", path);
            const page = inRange.slice(offset, offset + limit);
            return { transactions: page, meta: { hasNext: offset + limit < inRange.length, offset, limit } };
        },
    };
}


describe("splitWindows", () => {
    it("splits into back-to-back 7-day windows, the last one shorter", () => {
        expect(splitWindows({ from: "2026-01-01", to: "2026-01-17" }, "weekly")).toEqual([
            { from: "2026-01-01", to: "2026-01-07" },
            { from: "2026-01-08", to: "2026-01-14" },
            { from: "2026-01-15", to: "2026-01-17" },
        ]);
    });

    it("crosses month and year ends, and handles a one-day range", () => {
        expect(splitWindows({ from: "2025-12-29", to: "2026-01-04" }, "weekly")).toEqual([{ from: "2025-12-29", to: "2026-01-04" }]);
        expect(splitWindows({ from: "2026-02-26", to: "2026-03-05" }, "weekly")).toEqual([
            { from: "2026-02-26", to: "2026-03-04" },
            { from: "2026-03-05", to: "2026-03-05" },
        ]);
        expect(splitWindows({ from: "2026-03-01", to: "2026-03-01" }, "weekly")).toEqual([{ from: "2026-03-01", to: "2026-03-01" }]);
    });

    it("gives the whole range as one window for `all`", () => {
        expect(splitWindows({ from: "2026-01-01", to: "2026-04-30" }, "all")).toEqual([{ from: "2026-01-01", to: "2026-04-30" }]);
    });

    it("covers every day exactly once", () => {
        const windows = splitWindows({ from: "2026-01-01", to: "2026-04-30" }, "weekly");
        for (let i = 1; i < windows.length; i++) {
            const previousEnd = Date.parse(windows[i - 1]!.to);
            expect(Date.parse(windows[i]!.from) - previousEnd).toBe(86_400_000);
        }
        expect(windows[0]!.from).toBe("2026-01-01");
        expect(windows.at(-1)!.to).toBe("2026-04-30");
    });

    it("refuses bad dates and a backwards range", () => {
        expect(() => splitWindows({ from: "2026-02-30", to: "2026-03-01" }, "weekly")).toThrow(RangeError);
        expect(() => splitWindows({ from: "2026-1-1", to: "2026-03-01" }, "all")).toThrow(RangeError);
        expect(() => splitWindows({ from: "2026-03-02", to: "2026-03-01" }, "all")).toThrow(/after/);
    });
});

describe("fetchWindow", () => {
    it("pages by 100 until hasNext is false", async () => {
        const many = Array.from({ length: 250 }, (_, i) => ({ ...rows[i % rows.length], date: "2026-01-10T00:00:00-05:00" }));
        const simplii = fakeSimplii(many);
        const result = await fetchWindow(simplii, "acc-1", { from: "2026-01-01", to: "2026-01-31" });

        expect(result.transactions).toHaveLength(250);
        expect(result.pages).toBe(3);
        expect(simplii.queries.map((q) => q.offset)).toEqual([0, 100, 200]);
        expect(simplii.queries[0]).toEqual({
            accountId: "acc-1",
            filterBy: "range",
            fromDate: "2026-01-01",
            toDate: "2026-01-31",
            limit: PAGE_SIZE,
            offset: 0,
            sortAsc: true,
            sortByField: "date",
        });
    });

    it("makes one call when the first page says there is no more", async () => {
        let calls = 0;
        const simplii: SimpliiClient = {
            async get() {
                calls++;
                return { transactions: [rows[0]], meta: { hasNext: false } };
            },
        };
        const result = await fetchWindow(simplii, "acc-1", { from: "2026-01-01", to: "2026-01-07" });
        expect(result.transactions).toHaveLength(1);
        expect(result.pages).toBe(1);
        expect(calls).toBe(1);
    });

    it("drops fields the tool doesn't use, such as creditCardNumber", async () => {
        const row = { ...rows[0], creditCardNumber: "4500123456789012" };
        const result = await fetchWindow(fakeSimplii([row]), "acc-1", { from: "2026-01-01", to: "2026-12-31" });
        expect(result.transactions).toHaveLength(1);
        expect(result.transactions[0]).not.toHaveProperty("creditCardNumber");
    });

    it("stops on a non-200 reply and passes the error on", async () => {
        let calls = 0;
        const simplii: SimpliiClient = {
            async get() {
                calls++;
                if (calls === 2) throw new SimpliiForbiddenError("Simplii GET: 403", 403, "api-precheck-fail", "/ebm-ai/api/v1/json/transactions");
                return { transactions: [rows[0]], meta: { hasNext: true } };
            },
        };
        await expect(fetchWindow(simplii, "acc-1", { from: "2026-01-01", to: "2026-01-07" })).rejects.toBeInstanceOf(SimpliiForbiddenError);
        expect(calls).toBe(2);
    });

    it("reads 422 code 0121 on the first page as an empty window", async () => {
        const simplii: SimpliiClient = {
            get: async (path) => {
                throw new SimpliiResponseError("Simplii GET: 422 (0121)", 422, "0121", path);
            },
        };
        expect(await fetchWindow(simplii, "acc-1", { from: "2026-01-01", to: "2026-01-07" })).toEqual({ transactions: [], pages: 1, emptyWindows: 1 });
    });

    it("stops on 422 code 0121 after the first page, and on other 422 codes", async () => {
        let calls = 0;
        const later: SimpliiClient = {
            async get(path) {
                if (++calls === 2) throw new SimpliiResponseError("Simplii GET: 422 (0121)", 422, "0121", path);
                return { transactions: [rows[0]], meta: { hasNext: true } };
            },
        };
        await expect(fetchWindow(later, "acc-1", { from: "2026-01-01", to: "2026-01-07" })).rejects.toThrow(/0121/);

        const other: SimpliiClient = {
            get: async (path) => {
                throw new SimpliiResponseError("Simplii GET: 422 (0999)", 422, "0999", path);
            },
        };
        await expect(fetchWindow(other, "acc-1", { from: "2026-01-01", to: "2026-01-07" })).rejects.toThrow(/0999/);
        expect(isNoTransactions(new SimpliiResponseError("x", 500, "0121", "/p"))).toBe(false);
    });

    it("stops when a page's shape changed", async () => {
        const simplii: SimpliiClient = { get: async () => ({ transactions: [{ id: 1 }], meta: { hasNext: false } }) };
        await expect(fetchWindow(simplii, "acc-1", { from: "2026-01-01", to: "2026-01-07" })).rejects.toThrow(SimpliiResponseError);
    });

    it("stops when a page says there is more but is empty", async () => {
        const simplii: SimpliiClient = { get: async () => ({ transactions: [], meta: { hasNext: true } }) };
        await expect(fetchWindow(simplii, "acc-1", { from: "2026-01-01", to: "2026-01-07" })).rejects.toThrow(/sent none/);
    });

    it("stops after MAX_PAGES pages instead of looping forever", async () => {
        let calls = 0;
        const simplii: SimpliiClient = {
            async get() {
                calls++;
                return { transactions: [rows[0]], meta: { hasNext: true } };
            },
        };
        await expect(fetchWindow(simplii, "acc-1", { from: "2026-01-01", to: "2026-01-07" })).rejects.toThrow(/pages/);
        expect(calls).toBe(MAX_PAGES);
    });
});

describe("sameTransactions", () => {
    const parsed = SimpliiTransactionsResponseSchema.parse({ transactions: rows.slice(0, 5), meta: { hasNext: false } }).transactions;

    it("ignores order and ids (the Visa's ids are row indexes)", () => {
        const renumbered = parsed.map((t, i) => ({ ...t, id: String(100 + i) })).reverse();
        expect(sameTransactions(parsed, renumbered)).toBe(true);
    });

    it("notices a missing, extra or changed transaction", () => {
        expect(sameTransactions(parsed, parsed.slice(1))).toBe(false);
        expect(sameTransactions(parsed, [...parsed, parsed[0]!])).toBe(false);
        const changed = parsed.map((t, i) => (i === 2 ? { ...t, debit: (t.debit ?? 0) + 1 } : t));
        expect(transactionKey(changed[2]!)).not.toBe(transactionKey(parsed[2]!));
        expect(sameTransactions(parsed, changed)).toBe(false);
    });
});

describe("fetchTransactions", () => {
    const range = { from: "2026-01-01", to: "2026-04-30" };

    it("the fixture's replies parse with the shared schema", () => {
        for (const entry of Object.values(samples.transactions)) {
            if (!Array.isArray(entry.transactions)) continue;
            expect(SimpliiTransactionsResponseSchema.safeParse(entry).success).toBe(true);
        }
    });

    it("weekly and all give the same transactions for the same range (fixture rows)", async () => {
        const weekly = await fetchTransactions(fakeSimplii(rows), "acc-1", range, "weekly");
        const all = await fetchTransactions(fakeSimplii(rows), "acc-1", range, "all");

        expect(all.transactions).toHaveLength(rows.length); // every fixture row is in the range
        expect(weekly.pages).toBeGreaterThan(all.pages);
        expect(weekly.emptyWindows).toBeGreaterThan(0); // weeks in March and April have no fixture rows
        expect(sameTransactions(weekly.transactions, all.transactions)).toBe(true);
    });

    it("still matches when Simplii sends smaller pages than asked for, so both page", async () => {
        const weekly = await fetchTransactions(fakeSimplii(rows, { pageSize: 7 }), "acc-1", range, "weekly");
        const all = await fetchTransactions(fakeSimplii(rows, { pageSize: 7 }), "acc-1", range, "all");
        expect(all.pages).toBe(Math.ceil(rows.length / 7));
        expect(all.transactions).toHaveLength(rows.length);
        expect(sameTransactions(weekly.transactions, all.transactions)).toBe(true);
    });

    it("asks for each weekly window in date order", async () => {
        const simplii = fakeSimplii(rows);
        await fetchTransactions(simplii, "acc-1", { from: "2026-01-01", to: "2026-01-21" }, "weekly");
        expect(simplii.queries.map((q) => [q.fromDate, q.toDate])).toEqual([
            ["2026-01-01", "2026-01-07"],
            ["2026-01-08", "2026-01-14"],
            ["2026-01-15", "2026-01-21"],
        ]);
    });

    it("stops the whole fetch at the first failing window", async () => {
        const simplii = fakeSimplii(rows);
        let calls = 0;
        const failing: SimpliiClient = {
            async get(path, query) {
                if (++calls === 2) throw new SimpliiResponseError("Simplii GET: 500", 500, undefined, path);
                return simplii.get(path, query);
            },
        };
        await expect(fetchTransactions(failing, "acc-1", { from: "2026-01-01", to: "2026-01-21" }, "weekly")).rejects.toThrow(/500/);
        expect(calls).toBe(2);
    });
});
