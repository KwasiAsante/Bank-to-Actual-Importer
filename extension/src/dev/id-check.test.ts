import { describe, expect, it } from "vitest";
import type { SimpliiTransaction } from "../../../src/shared/simplii-schemas.js";
import { type AccountRows, baseRange, contentHash, describeDiff, diffAccount, diffSnapshots, type IdSnapshot, toRows } from "./id-check.js";

// Made-up rows shaped like Simplii's.
function txn(over: Partial<SimpliiTransaction> = {}): SimpliiTransaction {
    return {
        id: "-830392344",
        fitId: null,
        date: "2026-11-03T00:00:00-05:00",
        postedDate: "2026-11-03T00:00:00-05:00",
        debit: 30.75,
        credit: null,
        runningBalance: 1000,
        transactionDescription: "POS PURCHASE TIM HORTONS 7625",
        descriptionLine1: "POS PURCHASE",
        descriptionLine2: "TIM HORTONS 7625",
        descriptionLine3: null,
        transactionType: "POS",
        pendingIndicator: false,
        ...over,
    };
}

const account = (rows: AccountRows["rows"], last4 = "7993"): AccountRows => ({ last4, subCategory: "CHEQUING", rows });

describe("baseRange", () => {
    it("is a 30-day range ending a week before today", () => {
        expect(baseRange(new Date(2026, 11, 25, 12))).toEqual({ from: "2026-11-18", to: "2026-12-18" });
    });
});

describe("contentHash", () => {
    it("is the same for the same content, whatever the id", async () => {
        expect(await contentHash(txn({ id: "1" }))).toBe(await contentHash(txn({ id: "2", fitId: "999" })));
    });

    it("differs when the content differs", async () => {
        expect(await contentHash(txn())).not.toBe(await contentHash(txn({ debit: 30.76 })));
        expect(await contentHash(txn())).not.toBe(await contentHash(txn({ runningBalance: 969.25 })));
    });

    it("is 16 hex characters and holds no description or amount", async () => {
        const hash = await contentHash(txn());
        expect(hash).toMatch(/^[0-9a-f]{16}$/);
    });
});

describe("toRows", () => {
    it("uses fitId when present, else id", async () => {
        const rows = await toRows([txn({ id: "-5" }), txn({ id: "0", fitId: "202633406877590", debit: 1 })]);
        expect(rows.map((r) => [r.idBasis, r.from])).toEqual([
            ["-5", "id"],
            ["202633406877590", "fitId"],
        ]);
    });
});

describe("diffAccount", () => {
    it("counts unchanged ids", () => {
        const rows = [
            { idBasis: "a", from: "id" as const, content: "h1" },
            { idBasis: "b", from: "id" as const, content: "h2" },
        ];
        expect(diffAccount(account(rows), account(rows))).toMatchObject({ same: 2, changed: [], missing: 0, added: 0, from: "id" });
    });

    it("reports the same content under a new id as changed", () => {
        const before = account([{ idBasis: "a", from: "id", content: "h1" }]);
        const after = account([{ idBasis: "z", from: "id", content: "h1" }]);
        expect(diffAccount(before, after)).toMatchObject({ same: 0, changed: [["a", "z"]] });
    });

    it("reports rows that disappeared or appeared", () => {
        const before = account([{ idBasis: "a", from: "id", content: "h1" }]);
        const after = account([{ idBasis: "b", from: "id", content: "h2" }]);
        expect(diffAccount(before, after)).toMatchObject({ same: 0, changed: [], missing: 1, added: 1 });
    });

    it("pairs identical rows by sorted id, whatever their order", () => {
        const before = account([
            { idBasis: "b", from: "id", content: "h1" },
            { idBasis: "a", from: "id", content: "h1" },
        ]);
        const after = account([
            { idBasis: "a", from: "id", content: "h1" },
            { idBasis: "b", from: "id", content: "h1" },
            { idBasis: "c", from: "id", content: "h1" },
        ]);
        expect(diffAccount(before, after)).toMatchObject({ same: 2, changed: [], missing: 0, added: 1 });
    });
});

describe("diffSnapshots and describeDiff", () => {
    const base: IdSnapshot = {
        takenAt: Date.UTC(2026, 11, 25, 17),
        range: { from: "2026-11-18", to: "2026-12-18" },
        accounts: [account([{ idBasis: "-830392344", from: "id", content: "h1" }]), account([{ idBasis: "202633406877590", from: "fitId", content: "h9" }], "2201")],
    };

    it("says ALL SAME when nothing moved", () => {
        const now = { ...base, takenAt: base.takenAt + 4 * 86_400_000 };
        const { summary } = describeDiff(base, now, diffSnapshots(base, now));
        expect(summary).toMatch(/\(day 4\): ALL SAME; 2 same, 0 changed, 0 missing, 0 new$/);
    });

    it("counts an account that is gone as missing rows", () => {
        const now = { ...base, accounts: [base.accounts[0]!] };
        const diffs = diffSnapshots(base, now);
        expect(diffs[1]).toMatchObject({ last4: "2201", missing: 1 });
    });

    it("lists changed ids with only their last 4 digits", () => {
        const now = { ...base, accounts: [account([{ idBasis: "-830399999", from: "id", content: "h1" }]), base.accounts[1]!] };
        const { summary, lines } = describeDiff(base, now, diffSnapshots(base, now));
        expect(summary).toContain("1 CHANGED");
        expect(lines[0]).toContain("-#####2344 -> -#####9999");
        expect(lines.join("\n")).not.toContain("830392344");
    });
});
