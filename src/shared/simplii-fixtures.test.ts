// Checks on the masked Simplii samples in fixtures/ (#21): they must hold no real
// data, cover the accounts the tool imports, and match the shared schemas.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SimpliiAccountsResponseSchema, SimpliiTransactionsResponseSchema } from "./simplii-schemas.js";

const FIXTURES = join(import.meta.dirname, "..", "..", "fixtures");
const files = readdirSync(FIXTURES).filter((name) => name.endsWith(".json"));

interface Samples {
    accounts: unknown;
    transactions: Record<string, { category: string | null; subCategory: string | null; transactions: unknown[] | null; meta?: unknown; refusals: unknown[] }>;
}
const samples = JSON.parse(readFileSync(join(FIXTURES, "simplii-samples.json"), "utf8")) as Samples;

/** Every [key, value] pair in a JSON tree, with the nearest field name for array items. */
function* leaves(value: unknown, key = ""): Generator<[string, unknown]> {
    if (Array.isArray(value)) for (const item of value) yield* leaves(item, key);
    else if (typeof value === "object" && value !== null) for (const [k, v] of Object.entries(value)) yield* leaves(v, k);
    else yield [key, value];
}

describe.each(files)("fixtures/%s holds no real data", (name) => {
    const text = readFileSync(join(FIXTURES, name), "utf8");
    const json: unknown = JSON.parse(text);

    it("has no 16-digit (card-length) number, or any longer digit run", () => {
        expect(text).not.toMatch(/\d{16,}/);
    });

    it("has card and account numbers only as '#' plus 4 digits", () => {
        for (const [key, value] of leaves(json)) {
            if (["number", "creditCardNumber", "cardNumber", "accountNumber"].includes(key) && value !== null) {
                expect(value, key).toMatch(/^#+\d{4}$/);
            }
        }
    });

    it("has free text only as 'TEXT n', empty or null", () => {
        const freeText = ["nickname", "name", "fullName", "transactionDescription", "descriptionLine1", "descriptionLine2", "descriptionLine3", "transactionLocation", "referenceNumber"];
        for (const [key, value] of leaves(json)) {
            if (freeText.includes(key) && value !== null && value !== "") expect(value, key).toMatch(/^TEXT \d+$/);
        }
    });

    it("has no token-like field", () => {
        expect(text).not.toMatch(/x-auth-token|session_token|"token"/i);
    });

    it("has only made-up dates (January to April 2026)", () => {
        for (const match of text.matchAll(/"(\d{4})-(\d{2})-\d{2}/g)) {
            expect(`${match[1]}-${match[2]}`).toMatch(/^2026-0[1-4]$/);
        }
    });
});

describe("simplii-samples.json", () => {
    const entries = Object.values(samples.transactions);
    const kinds = entries.filter((e) => e.transactions !== null).map((e) => `${e.category}/${e.subCategory}`);

    it("covers chequing, savings, TFSA and Visa", () => {
        expect(kinds).toEqual(expect.arrayContaining(["DEPOSIT/CHEQUING", "DEPOSIT/SAVINGS", "REGISTERED_INVESTMENT/SAVINGS", "CREDIT/CREDIT_CARD"]));
    });

    it("parses with the accounts schema", () => {
        const parsed = SimpliiAccountsResponseSchema.parse(samples.accounts);
        expect(parsed.accounts.length).toBeGreaterThanOrEqual(6);
    });

    it("parses with the transactions schema, for every account that answered", () => {
        for (const entry of entries.filter((e) => e.transactions !== null)) {
            const parsed = SimpliiTransactionsResponseSchema.parse({ transactions: entry.transactions, meta: entry.meta });
            expect(parsed.transactions.length, `${entry.category}/${entry.subCategory}`).toBeGreaterThan(0);
        }
    });

    it("records what Simplii does with a dormant account: 422, code 0121", () => {
        const refused = entries.find((e) => e.transactions === null);
        expect(refused?.refusals).toContainEqual(expect.objectContaining({ httpStatus: 422, code: "0121" }));
    });

    it("shows the Visa's ids are row indexes and its fitId is set, while deposits have no fitId", () => {
        const visa = entries.find((e) => e.subCategory === "CREDIT_CARD")?.transactions as { id: string; fitId: string | null }[];
        const chequing = entries.find((e) => e.subCategory === "CHEQUING")?.transactions as { fitId: string | null }[];
        expect(visa.every((t) => /^\d{1,3}$/.test(t.id))).toBe(true);
        expect(visa.every((t) => t.fitId !== null)).toBe(true);
        expect(chequing.every((t) => t.fitId === null)).toBe(true);
    });
});
