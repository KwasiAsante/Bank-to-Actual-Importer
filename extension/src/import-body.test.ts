import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { IMPORT_TRANSACTION_FIELDS, ImportRequestSchema, type SimpliiTransaction, SimpliiTransactionSchema } from "../../src/shared/simplii-schemas.js";
import type { MatchedAccount } from "./accounts.js";
import { assertNoSecrets, buildImportRequest, ImportBodyError, toImportTransaction } from "./import-body.js";

// The masked capture of Dec 18, 2026 (fixtures/README.md). Its raw rows still carry every
// field Simplii sends, creditCardNumber included (masked to null there).
const samples = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "fixtures", "simplii-samples.json"), "utf8")) as {
    transactions: Record<string, { transactions?: Record<string, unknown>[] | null }>;
};
const rawRows = Object.values(samples.transactions).flatMap((entry) => entry.transactions ?? []);

// Made-up full numbers, as the accounts call would give them in the browser.
const CHEQUING_NUMBER = "00012345670001";
const CARD_NUMBER = "4500999988880005";
const TOKEN = "made-up-session-token-0123456789abcdef";
const secrets = { accountNumbers: [CHEQUING_NUMBER, CARD_NUMBER, "######0004"], token: TOKEN };

/** A raw Simplii row with a full card number in creditCardNumber, as the real API sends for the Visa. */
const rawVisaRow: Record<string, unknown> = { ...rawRows.find((row) => row.fitId)!, creditCardNumber: CARD_NUMBER, accountId: "hashed-account-id" };

/** What the paged fetch returns: the shared schema's parse (which already drops unknown fields). */
const parse = (row: unknown): SimpliiTransaction => SimpliiTransactionSchema.parse(row);

const chequing: MatchedAccount = { last4: "0001", id: "hashed-id-1", balance: 1234.56, category: "DEPOSIT", subCategory: "CHEQUING" };
const visa: MatchedAccount = { last4: "0005", id: "hashed-id-5", balance: -321.09, category: "CREDIT", subCategory: "CREDIT_CARD" };

describe("toImportTransaction", () => {
    it("keeps only the allowed fields from the shared schema", () => {
        // Even if an unparsed row slipped through, only allow-listed fields are copied.
        const copy = toImportTransaction(rawVisaRow as unknown as SimpliiTransaction);
        expect(Object.keys(copy).every((key) => (IMPORT_TRANSACTION_FIELDS as string[]).includes(key))).toBe(true);
        expect(copy).not.toHaveProperty("creditCardNumber");
        expect(copy).not.toHaveProperty("accountId");
        expect(copy.fitId).toBe(rawVisaRow.fitId);
    });

    it("leaves out fields Simplii didn't send", () => {
        const withoutBalance: Partial<SimpliiTransaction> = { ...parse(rawRows[0]) };
        delete withoutBalance.runningBalance;
        expect(toImportTransaction(withoutBalance as SimpliiTransaction)).not.toHaveProperty("runningBalance");
    });

    it("masks a known full number in free text, written plain or with spaces", () => {
        const row = parse({
            ...rawRows[0],
            transactionDescription: `TRANSFER TO ${CHEQUING_NUMBER}`,
            descriptionLine1: "CARD 4500 9999 8888 0005",
            descriptionLine2: "REF 123456",
        });
        const copy = toImportTransaction(row, ["00012345670001", "4500999988880005"]);
        expect(copy.transactionDescription).toBe("TRANSFER TO ##########0001");
        expect(copy.descriptionLine1).toBe("CARD ############0005");
        expect(copy.descriptionLine2).toBe("REF 123456");
    });
});

describe("buildImportRequest", () => {
    const fixtureRows = rawRows.map(parse);

    it("builds a body the importer's schema accepts, from the fixture's rows", () => {
        const body = buildImportRequest(
            [
                { account: chequing, transactions: fixtureRows.slice(0, 20) },
                { account: visa, transactions: fixtureRows.slice(20) },
            ],
            secrets,
        );
        expect(ImportRequestSchema.safeParse(body).success).toBe(true);
        expect(body.dryRun).toBe(false);
        expect(body.accounts.map((a) => [a.last4, a.balance, a.transactions.length])).toEqual([
            ["0001", 1234.56, 20],
            ["0005", -321.09, fixtureRows.length - 20],
        ]);
        expect(Object.keys(body.accounts[0]!).sort()).toEqual(["balance", "last4", "subCategory", "transactions"]);
    });

    it("never puts creditCardNumber, a full account number, the account id or the token in the request", () => {
        const body = buildImportRequest(
            [
                {
                    account: visa,
                    transactions: [
                        parse(rawVisaRow),
                        parse({ ...rawRows[0], transactionDescription: `PAYMENT FROM ${CHEQUING_NUMBER}` }),
                    ],
                },
            ],
            secrets,
            { dryRun: true },
        );
        const json = JSON.stringify(body);
        expect(json).not.toContain("creditCardNumber");
        expect(json).not.toContain(CARD_NUMBER);
        expect(json).not.toContain(CHEQUING_NUMBER);
        expect(json).not.toContain("hashed");
        expect(json).not.toContain(TOKEN);
        expect(body.dryRun).toBe(true);
    });

    it("stops when an account has no balance", () => {
        expect(() => buildImportRequest([{ account: { ...chequing, balance: null }, transactions: [] }], secrets)).toThrow(/0001 has no balance/);
    });

    it("stops when the body breaks the shared schema, naming the place only", () => {
        expect(() => buildImportRequest([], secrets)).toThrow(ImportBodyError);
        const twice = [
            { account: chequing, transactions: [] },
            { account: chequing, transactions: [] },
        ];
        expect(() => buildImportRequest(twice, secrets)).toThrow(/appears twice/);
    });

    it("stops when a full number is in a field that isn't masked, such as an id", () => {
        const row = parse({ ...rawRows[0], id: `X${CHEQUING_NUMBER}` });
        expect(() => buildImportRequest([{ account: chequing, transactions: [row] }], secrets)).toThrow(/transactions\.0\.id holds a full account number/);
    });

    it("stops when the token is in the body, without printing it", () => {
        const row = parse({ ...rawRows[0], transactionType: TOKEN });
        let message = "";
        try {
            buildImportRequest([{ account: chequing, transactions: [row] }], secrets);
        } catch (error) {
            message = (error as Error).message;
        }
        expect(message).toMatch(/transactionType holds the session token/);
        expect(message).not.toContain(TOKEN);
    });
});

describe("assertNoSecrets", () => {
    it("finds a full number split by dashes or spaces, and ignores the last 4 alone", () => {
        expect(() => assertNoSecrets({ a: "4500-9999-8888-0005" }, secrets)).toThrow(ImportBodyError);
        expect(() => assertNoSecrets({ a: ["x", { b: "acct 000123 4567 0001" }] }, secrets)).toThrow(/body\.a\.1\.b/);
        expect(() => assertNoSecrets({ a: "card ending 0005, ##########0001" }, secrets)).not.toThrow();
    });

    it("doesn't mistake dates and amounts for account numbers", () => {
        expect(() => assertNoSecrets({ date: "2026-01-07T00:00:00-05:00", debit: 4500999988880005 }, secrets)).not.toThrow();
    });
});
