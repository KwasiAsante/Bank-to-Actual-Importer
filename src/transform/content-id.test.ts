import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type ImportTransaction, SimpliiTransactionsResponseSchema } from "../shared/simplii-schemas.js";
import { amountCents, contentHash, contentIds, HASH_LENGTH, postedDay } from "./content-id.js";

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

describe("postedDay", () => {
    it("reads the day from Simplii's text, whatever the offset", () => {
        expect(postedDay(row())).toBe("2026-12-03");
        // Late evening in the bank's time zone is already the next day in UTC: still the 3rd.
        expect(postedDay(row({ postedDate: "2026-12-03T23:30:00-05:00" }))).toBe("2026-12-03");
    });

    it("refuses a row without a posted date (pending)", () => {
        expect(() => postedDay(row({ postedDate: null }))).toThrow(/pending/);
    });

    it("doesn't depend on the machine's time zone", () => {
        const saved = process.env.TZ;
        const hashes = ["UTC", "America/Toronto", "Pacific/Kiritimati", "Pacific/Pago_Pago"].map((zone) => {
            process.env.TZ = zone;
            return contentHash(row());
        });
        if (saved === undefined) delete process.env.TZ;
        else process.env.TZ = saved;
        expect(new Set(hashes).size).toBe(1);
    });
});

describe("amountCents", () => {
    it("is credit − debit in whole cents", () => {
        expect(amountCents({ debit: 30.75, credit: null })).toBe(-3075);
        expect(amountCents({ debit: null, credit: 1200 })).toBe(120_000);
        expect(amountCents({ debit: 0.1, credit: 0.2 })).toBe(10);
        expect(amountCents({ debit: null, credit: null })).toBe(0);
    });

    it("rounds away float noise", () => {
        expect(amountCents({ debit: 19.99, credit: null })).toBe(-1999);
        expect(amountCents({ debit: null, credit: 1.005 + 0.000_000_1 })).toBe(101);
    });
});

describe("contentHash", () => {
    it("is HASH_LENGTH hex characters", () => {
        expect(contentHash(row())).toMatch(new RegExp(`^[0-9a-f]{${HASH_LENGTH}}$`));
    });

    it("ignores the running balance, the row id, the transaction date, the type and fitId", () => {
        const base = contentHash(row());
        expect(contentHash(row({ runningBalance: 1.23 }))).toBe(base);
        expect(contentHash(row({ runningBalance: undefined }))).toBe(base);
        expect(contentHash(row({ id: "-830392344" }))).toBe(base);
        expect(contentHash(row({ date: "2026-12-02T00:00:00-05:00" }))).toBe(base);
        expect(contentHash(row({ transactionType: "XFR" }))).toBe(base);
    });

    it("ignores spaces around descriptions, and treats null and empty alike", () => {
        expect(contentHash(row({ descriptionLine1: "  POS PURCHASE ", descriptionLine3: "" }))).toBe(contentHash(row()));
        expect(contentHash(row({ descriptionLine3: undefined }))).toBe(contentHash(row()));
    });

    it.each<[string, Partial<ImportTransaction>]>([
        ["posted date", { postedDate: "2026-12-04T00:00:00-05:00" }],
        ["debit", { debit: 30.76 }],
        ["debit becomes a credit", { debit: null, credit: 30.75 }],
        ["transactionDescription", { transactionDescription: "POS PURCHASE TIM HORTONS 7626" }],
        ["descriptionLine1", { descriptionLine1: "INTERAC PURCHASE" }],
        ["descriptionLine2", { descriptionLine2: "TIM HORTONS 7626" }],
        ["descriptionLine3", { descriptionLine3: "TORONTO ON" }],
    ])("changes with the %s", (_, over) => {
        expect(contentHash(row(over))).not.toBe(contentHash(row()));
    });

    it("keeps fields apart: text can't move from one line to the next", () => {
        const a = row({ descriptionLine1: "AB", descriptionLine2: "C" });
        const b = row({ descriptionLine1: "A", descriptionLine2: "BC" });
        expect(contentHash(a)).not.toBe(contentHash(b));
    });
});

describe("contentIds", () => {
    const coffee = row();
    const rent = row({ debit: 1500, descriptionLine2: "RENT", transactionDescription: "RENT" });

    it("numbers identical rows on the same day #0, #1…", () => {
        const ids = contentIds([coffee, rent, { ...coffee, id: "2", runningBalance: 1 }]);
        const hash = contentHash(coffee);
        expect(ids[0]).toBe(`${hash}#0`);
        expect(ids[1]).toBe(`${contentHash(rent)}#0`);
        expect(ids[2]).toBe(`${hash}#1`);
    });

    it("starts again at #0 for the same transaction on another day", () => {
        const nextDay = row({ postedDate: "2026-12-04T00:00:00-05:00" });
        expect(contentIds([coffee, nextDay]).map((id) => id.slice(-2))).toEqual(["#0", "#0"]);
    });

    it("keeps the first row's id when its twin first appears in a later fetch", () => {
        const first = contentIds([rent, coffee]);
        const later = contentIds([rent, coffee, { ...coffee, id: "new" }]);
        expect(later.slice(0, 2)).toEqual(first);
        expect(later[2]).toBe(`${contentHash(coffee)}#1`);
    });

    it("gives the same set of ids whatever the page order or row ids", () => {
        const rows = [coffee, rent, row({ postedDate: "2026-12-05T00:00:00-05:00" })];
        const reordered = [rows[2]!, { ...rows[0]!, id: "x" }, { ...rows[1]!, id: "y", runningBalance: 0 }];
        expect(contentIds(reordered).sort()).toEqual(contentIds(rows).sort());
    });

    it("gives every row a different id", () => {
        const ids = contentIds([coffee, coffee, coffee, rent, rent]);
        expect(new Set(ids).size).toBe(5);
    });

    it("gives an empty list for no rows", () => {
        expect(contentIds([])).toEqual([]);
    });
});

describe("contentIds on the masked samples", () => {
    const samples = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "fixtures", "simplii-samples.json"), "utf8")) as {
        transactions: Record<string, { transactions: unknown[] | null; meta?: unknown }>;
    };
    const lists = Object.entries(samples.transactions)
        .filter(([, entry]) => entry.transactions !== null)
        .map(([name, entry]) => [name, SimpliiTransactionsResponseSchema.parse({ transactions: entry.transactions, meta: entry.meta ?? { hasNext: false } }).transactions] as const)
        .filter(([, list]) => list.some((t) => !t.fitId));

    it("covers at least one account without fitIds", () => {
        expect(lists.length).toBeGreaterThan(0);
    });

    it.each(lists)("%s: one unique id per posted row", (_, list) => {
        const posted = list.filter((t) => !t.pendingIndicator && t.postedDate);
        const ids = contentIds(posted);
        expect(new Set(ids).size).toBe(posted.length);
    });
});
