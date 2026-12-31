import { describe, expect, it } from "vitest";
import {
    describeIssues,
    IMPORT_TRANSACTION_FIELDS,
    ImportRequestSchema,
    SimpliiAccountsResponseSchema,
    SimpliiTransactionsResponseSchema,
} from "./simplii-schemas.js";

// Samples shaped like the recon's (spec: Endpoints observed; Data formats and
// transaction IDs). Numbers and names are made up; the field sets match Dec 16, 2026.

const account = {
    id: "a1b2c3d4e5f6",
    number: "00000000001234",
    nickname: null,
    capabilities: ["DOWNLOAD_TRANSACTIONS"],
    _type: "DepositAccount",
    categorization: { category: "DEPOSIT", subCategory: "CHEQUING", taxPlan: null },
    availableFunds: 100,
    totalPendingAmount: 0,
    balance: 9768.72,
    transit: "00000",
    status: "ACTIVE",
    displayAttributes: {},
    currency: "CAD",
    legalEntity: "SIMPLII",
    openDate: "2020-01-01",
    details: {},
    external: false,
};

/** A chequing POS purchase: fitId null, id is the bank's row id. */
const chequingTxn = {
    id: "693331237",
    accountId: "a1b2c3d4e5f6",
    date: "2026-12-03T00:00:00-05:00",
    postedDate: "2026-12-03T00:00:00-05:00",
    transactionDescription: "POS PURCHASE TIM HORTONS 7625",
    debit: 30.75,
    credit: null,
    runningBalance: 9768.72,
    transactionType: "POS",
    transactionTypeDescription: "Point of sale",
    fitId: null,
    pendingIndicator: false,
    creditCardNumber: null,
    descriptionLine1: "POS PURCHASE",
    descriptionLine2: "TIM HORTONS 7625",
    descriptionLine3: null,
    merchantCategoryId: 5814,
    transactionTags: [],
};

/** A Visa purchase: fitId set, id is only the row index, card number present. */
const visaTxn = {
    ...chequingTxn,
    id: "0",
    fitId: "202633406877590",
    date: "2026-12-02T00:00:00-05:00",
    creditCardNumber: "4500000000001234",
    transactionType: "PUR",
};

describe("SimpliiAccountsResponseSchema", () => {
    it("parses an accounts response and keeps only the fields the tool uses", () => {
        const parsed = SimpliiAccountsResponseSchema.parse({ accounts: [account] });
        expect(Object.keys(parsed.accounts[0] ?? {}).sort()).toEqual(["balance", "capabilities", "categorization", "id", "nickname", "number", "status"]);
        expect(parsed.accounts[0]?.categorization).toEqual({ category: "DEPOSIT", subCategory: "CHEQUING" });
    });

    it("accepts an empty list", () => {
        expect(SimpliiAccountsResponseSchema.parse({ accounts: [] }).accounts).toEqual([]);
    });

    it("rejects a changed shape", () => {
        expect(SimpliiAccountsResponseSchema.safeParse([account]).success).toBe(false);
        expect(SimpliiAccountsResponseSchema.safeParse({ accounts: [{ ...account, id: 42 }] }).success).toBe(false);
        expect(SimpliiAccountsResponseSchema.safeParse({ accounts: [{ ...account, number: "masked" }] }).success).toBe(false);
        expect(SimpliiAccountsResponseSchema.safeParse({ accounts: [{ ...account, categorization: undefined }] }).success).toBe(false);
    });
});

describe("SimpliiTransactionsResponseSchema", () => {
    const response = { transactions: [chequingTxn, visaTxn], meta: { hasNext: false, total: 2 } };

    it("parses both account kinds", () => {
        const parsed = SimpliiTransactionsResponseSchema.parse(response);
        expect(parsed.transactions.map((t) => [t.id, t.fitId])).toEqual([
            ["693331237", null],
            ["0", "202633406877590"],
        ]);
        expect(parsed.meta).toEqual({ hasNext: false });
    });

    it("drops creditCardNumber and every other field outside the schema", () => {
        const parsed = SimpliiTransactionsResponseSchema.parse(response);
        for (const txn of parsed.transactions) {
            expect(txn).not.toHaveProperty("creditCardNumber");
            expect(txn).not.toHaveProperty("merchantCategoryId");
            expect(Object.keys(txn).every((k) => (IMPORT_TRANSACTION_FIELDS as string[]).includes(k))).toBe(true);
        }
    });

    it("allows a missing fitId and description lines, and a null postedDate", () => {
        const sparse: Record<string, unknown> = { ...chequingTxn, postedDate: null };
        delete sparse.fitId;
        delete sparse.descriptionLine3;
        const parsed = SimpliiTransactionsResponseSchema.parse({ transactions: [sparse], meta: { hasNext: true } });
        expect(parsed.transactions[0]?.postedDate).toBeNull();
    });

    it("rejects amounts as text, bad dates and a missing hasNext", () => {
        const bad = [
            { transactions: [{ ...chequingTxn, debit: "30.75" }], meta: { hasNext: false } },
            { transactions: [{ ...chequingTxn, date: "2026-12-03" }], meta: { hasNext: false } },
            { transactions: [{ ...chequingTxn, pendingIndicator: "N" }], meta: { hasNext: false } },
            { transactions: [chequingTxn], meta: {} },
            { transactions: [chequingTxn] },
        ];
        for (const body of bad) expect(SimpliiTransactionsResponseSchema.safeParse(body).success).toBe(false);
    });
});

describe("ImportRequestSchema", () => {
    const parsedTxns = SimpliiTransactionsResponseSchema.parse({ transactions: [chequingTxn, visaTxn], meta: { hasNext: false } }).transactions;
    const body = { accounts: [{ last4: "1234", subCategory: "CHEQUING", balance: 9768.72, transactions: parsedTxns }] };

    it("accepts transactions as the Simplii schema parses them, and defaults dryRun to false", () => {
        expect(ImportRequestSchema.parse(body)).toEqual({ ...body, dryRun: false });
    });

    it("rejects creditCardNumber, or any other extra field, on a transaction", () => {
        for (const extra of [{ creditCardNumber: "4500000000001234" }, { merchantCategoryId: 5814 }]) {
            const tainted = { accounts: [{ ...body.accounts[0], transactions: [{ ...parsedTxns[0], ...extra }] }] };
            const result = ImportRequestSchema.safeParse(tainted);
            expect(result.success).toBe(false);
        }
    });

    it("rejects extra fields on the account and the body, such as a full number or a token", () => {
        expect(ImportRequestSchema.safeParse({ accounts: [{ ...body.accounts[0], number: "00000000001234" }] }).success).toBe(false);
        expect(ImportRequestSchema.safeParse({ ...body, token: "x" }).success).toBe(false);
    });

    it("needs exactly 4 digits, at least one account, and no account twice", () => {
        expect(ImportRequestSchema.safeParse({ accounts: [{ ...body.accounts[0], last4: "00001234" }] }).success).toBe(false);
        expect(ImportRequestSchema.safeParse({ accounts: [] }).success).toBe(false);
        expect(ImportRequestSchema.safeParse({ accounts: [body.accounts[0], body.accounts[0]] }).success).toBe(false);
    });

    it("needs the account's subCategory", () => {
        const withoutType: Record<string, unknown> = { ...body.accounts[0] };
        delete withoutType.subCategory;
        expect(ImportRequestSchema.safeParse({ accounts: [withoutType] }).success).toBe(false);
        expect(ImportRequestSchema.safeParse({ accounts: [{ ...withoutType, subCategory: "" }] }).success).toBe(false);
    });
});

describe("describeIssues", () => {
    it("names paths and expectations but never the values", () => {
        const result = ImportRequestSchema.safeParse({
            accounts: [{ last4: "1234", balance: "9768.72", transactions: [{ ...chequingTxn, creditCardNumber: "4500000000001234" }] }],
        });
        expect(result.success).toBe(false);
        if (result.success) return;
        const text = describeIssues(result.error);
        expect(text).toContain("accounts.0.balance");
        expect(text).toContain("creditCardNumber");
        expect(text).not.toContain("4500000000001234");
        expect(text).not.toContain("9768.72");
    });

    it("caps the list", () => {
        const result = SimpliiTransactionsResponseSchema.safeParse({ transactions: Array(10).fill({}), meta: {} });
        expect(result.success).toBe(false);
        if (!result.success) expect(describeIssues(result.error, 2)).toMatch(/\(\+\d+ more\)$/);
    });
});
