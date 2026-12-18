import { describe, expect, it } from "vitest";
import {
    isAccountsApp,
    NotSignedInError,
    readSessionToken,
    SESSION_TOKEN_KEY,
    SessionToken,
    TokenFormatError,
    waitForSessionToken,
    type TokenStorage,
} from "./session-token.js";

// A made-up token: the same shape as Simplii's (43 URL-safe characters), not a real one.
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";

function storageWith(value: string | null): TokenStorage {
    return { getItem: (key) => (key === SESSION_TOKEN_KEY ? value : null) };
}

describe("isAccountsApp", () => {
    it("matches Simplii's accounts app, with any hash route", () => {
        expect(isAccountsApp("https://online.simplii.com/ebm-resources/public/simplii/online-banking/accounts/client/index.html")).toBe(true);
        expect(
            isAccountsApp("https://online.simplii.com/ebm-resources/public/simplii/online-banking/accounts/client/index.html#/accounts/summary"),
        ).toBe(true);
    });

    it("does not match the sign-on app, other sites or bad URLs", () => {
        expect(isAccountsApp("https://online.simplii.com/ebm-resources/public/simplii/online-banking/client/index.html#/auth/signon")).toBe(false);
        expect(isAccountsApp("https://example.com/ebm-resources/public/simplii/online-banking/accounts/client/index.html")).toBe(false);
        expect(isAccountsApp("http://online.simplii.com/ebm-resources/public/simplii/online-banking/accounts/")).toBe(false);
        expect(isAccountsApp("not a url")).toBe(false);
    });
});

describe("readSessionToken", () => {
    it("decodes the JSON-encoded string Simplii stores", () => {
        expect(readSessionToken(storageWith(JSON.stringify(TOKEN)))).toBe(TOKEN);
    });

    it("throws NotSignedInError when nothing is stored", () => {
        expect(() => readSessionToken(storageWith(null))).toThrow(NotSignedInError);
        expect(() => readSessionToken(storageWith(""))).toThrow(NotSignedInError);
    });

    it("throws TokenFormatError for a raw (unencoded) token, which Simplii would refuse", () => {
        expect(() => readSessionToken(storageWith(TOKEN))).toThrow(TokenFormatError);
    });

    it("throws TokenFormatError for JSON that isn't a usable string", () => {
        for (const stored of ["null", "42", '{"token":"x"}', '""', JSON.stringify("has space"), JSON.stringify(JSON.stringify(TOKEN))]) {
            expect(() => readSessionToken(storageWith(stored)), stored).toThrow(TokenFormatError);
        }
    });

    it("never puts the token in an error message", () => {
        for (const stored of [TOKEN, JSON.stringify(TOKEN + " x"), JSON.stringify(JSON.stringify(TOKEN))]) {
            try {
                readSessionToken(storageWith(stored));
                expect.unreachable();
            } catch (error) {
                expect(String(error)).not.toContain(TOKEN.slice(0, 8));
            }
        }
    });
});

describe("waitForSessionToken", () => {
    /** A clock that only moves when the code under test sleeps. */
    function fakeClock() {
        let time = 0;
        return { now: () => time, sleep: async (ms: number) => void (time += ms) };
    }

    it("returns at once when the token is already there", async () => {
        const clock = fakeClock();
        await expect(waitForSessionToken(storageWith(JSON.stringify(TOKEN)), clock)).resolves.toBe(TOKEN);
        expect(clock.now()).toBe(0);
    });

    it("keeps looking until the page stores the token", async () => {
        const clock = fakeClock();
        const storage: TokenStorage = { getItem: () => (clock.now() >= 1500 ? JSON.stringify(TOKEN) : null) };
        await expect(waitForSessionToken(storage, { ...clock, intervalMs: 500 })).resolves.toBe(TOKEN);
        expect(clock.now()).toBe(1500);
    });

    it("gives up with NotSignedInError after the timeout", async () => {
        const clock = fakeClock();
        await expect(waitForSessionToken(storageWith(null), { ...clock, timeoutMs: 2000, intervalMs: 500 })).rejects.toThrow(
            NotSignedInError,
        );
        expect(clock.now()).toBe(2000);
    });

    it("does not wait out a format problem", async () => {
        const clock = fakeClock();
        await expect(waitForSessionToken(storageWith(TOKEN), clock)).rejects.toThrow(TokenFormatError);
        expect(clock.now()).toBe(0);
    });
});

describe("SessionToken", () => {
    it("holds, returns and clears the token", () => {
        const held = new SessionToken();
        expect(held.present).toBe(false);
        expect(() => held.get()).toThrow(NotSignedInError);
        held.set(TOKEN);
        expect(held.present).toBe(true);
        expect(held.get()).toBe(TOKEN);
        held.clear();
        expect(held.present).toBe(false);
    });

    it("does not show the token when serialized or spread", () => {
        const held = new SessionToken();
        held.set(TOKEN);
        expect(JSON.stringify({ held })).not.toContain(TOKEN);
        expect(JSON.stringify({ ...held })).not.toContain(TOKEN);
        expect(Object.keys(held)).toEqual([]);
    });
});
