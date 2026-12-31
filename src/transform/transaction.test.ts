import { describe, expect, it } from "vitest";
import { sampleRow as row } from "./sample-row.js";
import { amountCents, postedDay, toActualCore } from "./transaction.js";

describe("postedDay", () => {
    it("reads the day from Simplii's text, whatever the offset", () => {
        expect(postedDay(row())).toBe("2026-12-03");
        expect(postedDay(row({ postedDate: "2026-07-03T00:00:00-04:00" }))).toBe("2026-07-03");
        // Late evening in the bank's time zone is already the next day in UTC: still the 3rd.
        expect(postedDay(row({ postedDate: "2026-12-03T23:30:00-05:00" }))).toBe("2026-12-03");
    });

    it("uses postedDate, not date (the Visa's date can be a day earlier)", () => {
        expect(postedDay(row({ date: "2026-01-17T00:00:00-05:00", postedDate: "2026-01-18T00:00:00-05:00" }))).toBe("2026-01-18");
    });

    it("refuses a row without a posted date (pending)", () => {
        expect(() => postedDay(row({ postedDate: null }))).toThrow(/pending/);
    });

    it("gives the same day in any machine time zone", () => {
        const saved = process.env.TZ;
        try {
            const days = ["UTC", "America/Toronto", "America/Vancouver", "Pacific/Kiritimati", "Pacific/Pago_Pago"].map((zone) => {
                process.env.TZ = zone;
                return toActualCore(row()).date;
            });
            expect(days).toEqual(Array(5).fill("2026-12-03"));
        } finally {
            if (saved === undefined) delete process.env.TZ;
            else process.env.TZ = saved;
        }
    });
});

describe("amountCents", () => {
    it("is credit − debit in whole cents, a debit negative", () => {
        expect(amountCents({ debit: 30.75, credit: null })).toBe(-3075);
        expect(amountCents({ debit: null, credit: 1200 })).toBe(120_000);
        expect(amountCents({ debit: null, credit: null })).toBe(0);
        expect(amountCents({ debit: 0, credit: 0 })).toBe(0);
    });

    it.each([
        [{ debit: 19.99, credit: null }, -1999],
        [{ debit: 0.1, credit: 0.2 }, 10],
        [{ debit: null, credit: 0.1 + 0.2 }, 30],
        [{ debit: 1.15, credit: null }, -115],
        [{ debit: null, credit: 4.35 }, 435],
        [{ debit: 1234567.89, credit: null }, -123_456_789],
    ])("has no float drift: %o → %i", (sides, expected) => {
        expect(amountCents(sides)).toBe(expected);
        expect(Number.isInteger(amountCents(sides))).toBe(true);
    });

    it("refuses an amount too large for whole cents", () => {
        expect(() => amountCents({ debit: null, credit: 1e15 })).toThrow(RangeError);
        expect(() => amountCents({ debit: Number.POSITIVE_INFINITY, credit: null })).toThrow(RangeError);
    });
});

describe("toActualCore", () => {
    it("maps date, amount and cleared", () => {
        expect(toActualCore(row())).toEqual({ date: "2026-12-03", amount: -3075, cleared: true });
        expect(toActualCore(row({ debit: null, credit: 1500, postedDate: "2026-11-28T00:00:00-05:00" }))).toEqual({ date: "2026-11-28", amount: 150_000, cleared: true });
    });

    it("reads nothing else: the running balance, descriptions and ids don't matter", () => {
        expect(toActualCore(row({ runningBalance: 1, descriptionLine1: "X", id: "9", fitId: "8" }))).toEqual(toActualCore(row()));
    });
});
