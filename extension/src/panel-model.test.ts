import { describe, expect, it } from "vitest";
import { ImportBodyError } from "./import-body.js";
import { failureText, type PanelState, panelText, safeText } from "./panel-model.js";
import { NotSignedInError, TokenFormatError } from "./session-token.js";
import { SimpliiForbiddenError, SimpliiResponseError, SimpliiUnauthorizedError } from "./simplii-client.js";

// Made up.
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";
const CARD = "4500999988880005";

/** Every piece of text the panel would show. */
const allText = (state: PanelState, token?: string) => {
    const text = panelText(state, token);
    return [text.heading, ...text.lines, text.problem ?? "", text.nextStep ?? ""].join("\n");
};

describe("panelText", () => {
    it("shows each phase with one line per account by its last 4", () => {
        const text = panelText({
            phase: "fetching",
            accounts: [
                { last4: "0001", state: "fetched", fetched: 94 },
                { last4: "0002", state: "fetching" },
                { last4: "0003", state: "waiting" },
            ],
            skipped: [{ last4: "0004", reason: "dormant" }],
            detail: "Last 30 days, 2026-11-19 to 2026-12-18.",
        });
        expect(text).toEqual({
            heading: "Fetching transactions…",
            tone: "busy",
            lines: ["•••• 0001: 94 fetched", "•••• 0002: fetching…", "•••• 0003: waiting", "•••• 0004: skipped (dormant)", "Last 30 days, 2026-11-19 to 2026-12-18."],
        });
    });

    it("shows importer counts and the sign-out when done", () => {
        const text = panelText({ phase: "done", accounts: [{ last4: "0001", state: "imported", added: 3, updated: 1 }], signedOut: true });
        expect(text.tone).toBe("ok");
        expect(text.lines).toEqual(["•••• 0001: 3 added, 1 updated", "Signed out of Simplii."]);
        expect(panelText({ phase: "done", accounts: [], signedOut: false }).lines).toEqual(["Signing out of Simplii failed: sign out yourself."]);
    });

    it("never shows more than the last 4 of an account, even if given a full number", () => {
        const shown = allText({
            phase: "fetching",
            accounts: [{ last4: CARD, state: "waiting" }],
            skipped: [{ last4: "12345", reason: `card ${CARD}` }],
            detail: `transfer to 00012345670001 and ${CARD}`,
        });
        expect(shown).not.toMatch(/\d{5,}/);
        expect(shown).toContain("•••• ????: waiting");
        expect(shown).toContain("############0005");
        expect(shown).toContain("##########0001");
    });

    it("keeps dates and short numbers as they are", () => {
        expect(safeText("2026-11-19 to 2026-12-18, code 0121")).toBe("2026-11-19 to 2026-12-18, code 0121");
    });

    it("never shows the token, wherever it appears", () => {
        const shown = allText(
            {
                phase: "failed",
                accounts: [],
                skipped: [{ last4: "0001", reason: TOKEN }],
                detail: `token ${TOKEN}`,
                failure: { problem: `refused ${TOKEN}`, nextStep: TOKEN },
            },
            TOKEN,
        );
        expect(shown).not.toContain(TOKEN);
        expect(shown).toContain("[hidden]");
    });

    it("shows the problem and the next step on failure", () => {
        const text = panelText({ phase: "failed", accounts: [{ last4: "0001", state: "failed" }], failure: { problem: "Simplii GET x: 500", nextStep: "Try again." } });
        expect(text.tone).toBe("error");
        expect(text.heading).toBe("Stopped: nothing more was imported");
        expect(text.lines).toEqual(["•••• 0001: failed"]);
        expect(text.problem).toBe("Simplii GET x: 500");
        expect(text.nextStep).toBe("Try again.");
    });

    it("caps long free text", () => {
        expect(safeText("x".repeat(500))).toHaveLength(200);
    });
});

describe("failureText", () => {
    const path = "/ebm-ai/api/v1/json/transactions";
    const cases: [string, unknown, RegExp][] = [
        ["not signed in", new NotSignedInError("No session token"), /Sign in to Simplii/],
        ["token format", new TokenFormatError("changed"), /Simplii may have changed/],
        ["401", new SimpliiUnauthorizedError("401", 401, undefined, path), /session ended\. Sign in again/],
        ["403", new SimpliiForbiddenError("403", 403, "api-precheck-fail", path), /Sign out, sign in again/],
        ["no answer", new SimpliiResponseError("timed out", 0, undefined, path), /internet connection/],
        ["unexpected reply", new SimpliiResponseError("500", 500, undefined, path), /Simplii may have changed: report it/],
        ["safety check", new ImportBodyError("body.accounts.0.transactions.0.id holds a full account number"), /nothing was sent/],
        ["anything else", new Error("bug"), /Start a new round/],
        ["not an Error", "odd", /Start a new round/],
    ];

    it.each(cases)("says what to do next: %s", (_name, error, next) => {
        const text = failureText(error);
        expect(text.nextStep).toMatch(next);
        expect(text.problem.length).toBeGreaterThan(0);
    });

    it("keeps the error's own message as the problem", () => {
        expect(failureText(new SimpliiResponseError("Simplii GET x: 500", 500, undefined, path)).problem).toBe("Simplii GET x: 500");
        expect(failureText("odd").problem).toBe("An unknown error.");
    });
});
