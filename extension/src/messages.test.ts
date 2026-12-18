import { describe, expect, it } from "vitest";
import { isContentMessage, isFromSimpliiTab } from "./messages.js";

describe("isContentMessage", () => {
    it("accepts the known messages", () => {
        expect(isContentMessage({ type: "signed-in" })).toBe(true);
        expect(isContentMessage({ type: "session-error", error: "token-format", message: "changed" })).toBe(true);
        expect(isContentMessage({ type: "session-ended", ended: true })).toBe(true);
        expect(isContentMessage({ type: "session-ended", ended: false })).toBe(true);
    });

    it("rejects a session-ended message without a boolean or with extra fields", () => {
        expect(isContentMessage({ type: "session-ended" })).toBe(false);
        expect(isContentMessage({ type: "session-ended", ended: "yes" })).toBe(false);
        expect(isContentMessage({ type: "session-ended", ended: true, token: "x" })).toBe(false);
    });

    it("rejects anything else, including a signed-in message with extra fields such as a token", () => {
        expect(isContentMessage({ type: "signed-in", token: "x" })).toBe(false);
        expect(isContentMessage({ type: "session-error", error: "other", message: "" })).toBe(false);
        expect(isContentMessage({ type: "unknown" })).toBe(false);
        expect(isContentMessage(null)).toBe(false);
        expect(isContentMessage("signed-in")).toBe(false);
    });
});

describe("isFromSimpliiTab", () => {
    const id = "abcdefghijklmnopabcdefghijklmnop";
    const url = "https://online.simplii.com/ebm-resources/public/simplii/online-banking/accounts/client/index.html";

    it("accepts our content script in a Simplii tab", () => {
        expect(isFromSimpliiTab({ id, url, tab: {} }, id)).toBe(true);
    });

    it("rejects other extensions, extension pages and other sites", () => {
        expect(isFromSimpliiTab({ id: "other", url, tab: {} }, id)).toBe(false);
        expect(isFromSimpliiTab({ id, url }, id)).toBe(false);
        expect(isFromSimpliiTab({ id, url: "https://online.simplii.com.evil.example/", tab: {} }, id)).toBe(false);
        expect(isFromSimpliiTab({ id, tab: {} }, id)).toBe(false);
    });
});
