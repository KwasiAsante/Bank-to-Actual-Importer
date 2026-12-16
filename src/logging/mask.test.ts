import { describe, expect, it } from "vitest";
import { maskDigitRuns, maskLast4, REDACTED, sanitize, sanitizeLogLine } from "./mask.js";

const CARD = "4500123412341234";

describe("maskLast4", () => {
    it("keeps only the last 4 digits", () => {
        expect(maskLast4(CARD)).toBe("****1234");
        expect(maskLast4("4500 1234 1234 9876")).toBe("****9876");
    });

    it("hides short values completely", () => {
        expect(maskLast4("12")).toBe("****");
    });
});

describe("maskDigitRuns", () => {
    it.each([
        ["card 4500123412341234 used", "card ****1234 used"],
        ["card 4500 1234 1234 1234 used", "card ****1234 used"],
        ["card 4500-1234-1234-1234 used", "card ****1234 used"],
        ["account 000070667993", "account ****7993"],
        ["19 digits 4500123412341234567", "19 digits ****4567"],
    ])("masks %j", (input, expected) => {
        expect(maskDigitRuns(input)).toBe(expected);
    });

    it.each([
        "transaction 693331237 imported",
        "window 2026-11-01 2026-12-13",
        "balance 9768.72",
        "account 7993",
        "20 digits 12345678901234567890",
    ])("leaves %j alone", (input) => {
        expect(maskDigitRuns(input)).toBe(input);
    });
});

describe("sanitize", () => {
    it.each(["password", "Password", "token", "sessionToken", "X-Auth-Token", "x_auth_token", "apiKey", "api_key", "authorization", "Cookie", "otvc", "clientSecret"])(
        "redacts the value under %j",
        (key) => {
            expect(sanitize({ [key]: "s3cret-value" })).toEqual({ [key]: REDACTED });
        },
    );

    it("keeps null and undefined secrets as they are, so 'not set' stays visible", () => {
        expect(sanitize({ token: null })).toEqual({ token: null });
    });

    it("masks card and account number keys to the last 4", () => {
        expect(sanitize({ card: CARD, number: "000070667993", accountNumber: 70667993 })).toEqual({
            card: "****1234",
            number: "****7993",
            accountNumber: "****7993",
        });
    });

    it("masks digit runs in any other string, at any depth", () => {
        expect(sanitize({ a: { b: [{ note: `paid with ${CARD}` }] } })).toEqual({
            a: { b: [{ note: "paid with ****1234" }] },
        });
    });

    it("redacts secrets at any depth", () => {
        expect(sanitize({ request: { headers: { "X-Auth-Token": "abc" } } })).toEqual({
            request: { headers: { "X-Auth-Token": REDACTED } },
        });
    });

    it("leaves known ID keys alone", () => {
        const record = { fitId: "202633406877590", id: "-830392344", time: 1797389078412 };
        expect(sanitize(record)).toEqual(record);
    });

    it("masks long integers that are not under a known ID key", () => {
        expect(sanitize({ value: 4500123412341234 })).toEqual({ value: "****1234" });
    });

    it("leaves ordinary values alone", () => {
        const record = { amount: -3075, payee: "TIM HORTONS 7625", ok: true, nothing: null };
        expect(sanitize(record)).toEqual(record);
    });
});

describe("sanitizeLogLine", () => {
    it("sanitizes a JSON line and keeps the trailing newline", () => {
        const line = `${JSON.stringify({ msg: `card ${CARD}`, token: "abc" })}\n`;
        expect(sanitizeLogLine(line)).toBe(`${JSON.stringify({ msg: "card ****1234", token: REDACTED })}\n`);
    });

    it("falls back to masking digits when the line is not JSON", () => {
        expect(sanitizeLogLine(`not json ${CARD}\n`)).toBe("not json ****1234\n");
    });
});
