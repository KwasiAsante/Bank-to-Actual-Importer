import { describe, expect, it } from "vitest";
import { Sanitizer, shapeLike } from "./sanitize.js";

// Made-up "real" values, shaped like Simplii's.
const account = {
    id: "a1B2c3D4e5F6",
    number: "00000700012345",
    nickname: "Rent money",
    capabilities: ["DOWNLOAD_TRANSACTIONS"],
    categorization: { category: "DEPOSIT", subCategory: "CHEQUING", taxPlan: null },
    balance: { amount: 9768.72, currency: "CAD" },
    transit: "06142",
    openDate: "2019-04-11",
    external: false,
};

const visaTxn = {
    id: "0",
    accountId: "a1B2c3D4e5F6",
    date: "2026-12-02T00:00:00-05:00",
    postedDate: "2026-12-03T00:00:00-05:00",
    fitId: "202633406877590",
    creditCardNumber: "4500123412349876",
    debit: 30.75,
    credit: null,
    descriptionLine1: "TIM HORTONS 7625",
    descriptionLine2: "TORONTO ON",
    transactionType: "PUR",
    pendingIndicator: false,
    interacInfo: { senderName: "Jane Example", email: "jane@example.com" },
};

describe("Sanitizer", () => {
    it("keeps field names, types, nulls and enum values", () => {
        const out = new Sanitizer().sanitize(account) as typeof account;
        expect(Object.keys(out)).toEqual(Object.keys(account));
        expect(out.capabilities).toEqual(["DOWNLOAD_TRANSACTIONS"]);
        expect(out.categorization).toEqual({ category: "DEPOSIT", subCategory: "CHEQUING", taxPlan: null });
        expect(out.external).toBe(false);
        expect(typeof out.balance.amount).toBe("number");
        expect(out.balance.currency).toBe("CAD");
    });

    it("masks card and account numbers to '#' plus a made-up last 4", () => {
        const s = new Sanitizer();
        const acct = s.sanitize(account) as typeof account;
        const txn = s.sanitize(visaTxn) as typeof visaTxn;
        expect(acct.number).toMatch(/^#{10}\d{4}$/);
        expect(acct.number.endsWith("2345")).toBe(false);
        expect(txn.creditCardNumber).toMatch(/^#{12}\d{4}$/);
        expect(txn.creditCardNumber.endsWith("9876")).toBe(false);
    });

    it("replaces ids with same-shaped made-up ones, keeping links between them", () => {
        const s = new Sanitizer();
        const acct = s.sanitize(account) as typeof account;
        const txn = s.sanitize(visaTxn) as typeof visaTxn;
        expect(acct.id).not.toBe(account.id);
        expect(acct.id).toMatch(/^[a-z]\d[A-Z]\d[a-z]\d[A-Z]\d[a-z]\d[A-Z]\d$/);
        expect(txn.accountId).toBe(acct.id);
        expect(txn.fitId).toMatch(/^\d{15}$/);
        expect(txn.fitId).not.toBe(visaTxn.fitId);
        expect(txn.id).toBe("0"); // the Visa's row index stays: it is the pattern under test
    });

    it("moves dates to made-up days but keeps their format", () => {
        const txn = new Sanitizer().sanitize(visaTxn) as typeof visaTxn;
        expect(txn.date).toBe("2026-01-01T00:00:00-05:00");
        expect(txn.postedDate).toBe("2026-01-02T00:00:00-05:00");
    });

    it("replaces free text, including names and emails, and keeps repeats as repeats", () => {
        const s = new Sanitizer();
        const [a, b] = s.sanitize([visaTxn, visaTxn]) as (typeof visaTxn)[];
        expect(a?.descriptionLine1).toMatch(/^TEXT \d+$/);
        expect(a?.interacInfo.senderName).toMatch(/^TEXT \d+$/);
        expect(a?.interacInfo.email).toMatch(/^TEXT \d+$/);
        expect(b?.descriptionLine1).toBe(a?.descriptionLine1);
    });

    it("changes amounts but keeps sign, decimals and zero", () => {
        const out = new Sanitizer().sanitize({ debit: 30.75, credit: -12.5, units: 3, total: 0 }) as Record<string, number>;
        expect(out.debit).not.toBe(30.75);
        expect(out.debit).toBeGreaterThan(0);
        expect(out.credit).toBeLessThan(0);
        expect(Number.isInteger(out.units)).toBe(true);
        expect(out.total).toBe(0);
    });

    it("leaves no real value behind, and its leak check passes", () => {
        const s = new Sanitizer();
        const out = s.sanitize({ accounts: [account], transactions: [visaTxn] });
        const text = JSON.stringify(out);
        for (const real of ["a1B2c3D4e5F6", "00000700012345", "Rent money", "06142", "202633406877590", "4500123412349876", "TIM HORTONS", "Jane", "jane@example.com", "9768.72"]) {
            expect(text).not.toContain(real);
        }
        expect(() => s.assertNoLeaks(out)).not.toThrow();
    });

    it("the leak check catches a real value that slipped through, and names where without the value", () => {
        const s = new Sanitizer();
        s.sanitize(visaTxn);
        let message = "";
        try {
            s.assertNoLeaks({ list: [{ note: "TIM HORTONS 7625" }] });
        } catch (error) {
            message = (error as Error).message;
        }
        expect(message).toContain("list[0].note");
        expect(message).toContain('"text" field');
        expect(message).not.toContain("TIM HORTONS");
    });

    it("the leak check also looks at field names", () => {
        const s = new Sanitizer();
        s.sanitize(visaTxn);
        expect(() => s.assertNoLeaks({ "TIM HORTONS 7625": 1 })).toThrow(/Nothing was saved/);
    });

    it("the leak check ignores fields kept on purpose", () => {
        const s = new Sanitizer();
        s.sanitize({ descriptionLine1: "POS PURCHASE" });
        expect(() => s.assertNoLeaks({ transactionTypeDescription: "POS PURCHASE" })).not.toThrow();
    });

    it("never makes up an amount equal to a real one in the input", () => {
        // 11.11 is what the first made-up amount would be; it is also a real amount here.
        const out = new Sanitizer().run({ a: 50.5, b: 11.11 }) as Record<string, number>;
        expect(out.a).not.toBe(11.11);
        expect(out.a).not.toBe(50.5);
        expect(out.b).not.toBe(11.11);
        expect(out.a).not.toBe(out.b);
    });

    it("masks long digit runs even in kept fields", () => {
        expect(new Sanitizer().sanitize("REF 123456789", "transactionTypeDescription")).toBe("REF #########");
    });
});

describe("shapeLike", () => {
    it("keeps length and character kinds, and different counters give different values", () => {
        expect(shapeLike("693331237", 1)).toBe("000000001");
        expect(shapeLike("-830392344", 2)).toBe("-000000002");
        expect(shapeLike("abcdef", 3)).toMatch(/^[a-z]{6}$/);
        expect(shapeLike("abcdef", 3)).not.toBe(shapeLike("abcdef", 4));
    });
});
