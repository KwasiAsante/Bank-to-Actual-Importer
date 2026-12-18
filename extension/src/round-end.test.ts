import { describe, expect, it } from "vitest";
import { endSessionSafely, finishRound, type SessionEnd } from "./round-end.js";
import { type EndSessionResult, SimpliiResponseError } from "./simplii-client.js";

/** Records the order things happen in. */
function recorder(signOut: () => Promise<EndSessionResult>) {
    const events: string[] = [];
    const warnings: string[] = [];
    const ends: SessionEnd[] = [];
    const options = {
        endSession: async () => {
            events.push("sign-out");
            return signOut();
        },
        afterEnd: (session: SessionEnd) => {
            events.push("after-end");
            ends.push(session);
        },
        warn: (message: string) => warnings.push(message),
    };
    return { events, warnings, ends, options };
}

const signOutFails = async (): Promise<EndSessionResult> => {
    throw new SimpliiResponseError("Simplii DELETE /ebm-anp/api/v1/json/sessions: 500", 500, undefined, "/ebm-anp/api/v1/json/sessions");
};

describe("finishRound", () => {
    it("signs out after a successful round and returns its value", async () => {
        const r = recorder(async () => "ended");
        const outcome = await finishRound(async () => {
            r.events.push("work");
            return 42;
        }, r.options);
        expect(outcome).toEqual({ ok: true, value: 42, session: { ended: true, how: "ended" } });
        expect(r.events).toEqual(["work", "sign-out", "after-end"]);
        expect(r.warnings).toEqual([]);
    });

    it("signs out after a failed round and returns the round's error", async () => {
        const r = recorder(async () => "ended");
        const failure = new Error("import refused");
        const outcome = await finishRound(async () => {
            throw failure;
        }, r.options);
        expect(outcome).toEqual({ ok: false, error: failure, session: { ended: true, how: "ended" } });
        expect(r.events).toEqual(["sign-out", "after-end"]);
    });

    it("logs a failed sign-out without hiding a successful result", async () => {
        const r = recorder(signOutFails);
        const outcome = await finishRound(async () => "done", r.options);
        expect(outcome.ok).toBe(true);
        expect(outcome.ok && outcome.value).toBe("done");
        expect(outcome.session).toEqual({ ended: false, error: "Simplii DELETE /ebm-anp/api/v1/json/sessions: 500" });
        expect(r.warnings).toEqual(["signing out of Simplii failed: Simplii DELETE /ebm-anp/api/v1/json/sessions: 500"]);
        expect(r.ends).toEqual([outcome.session]);
    });

    it("logs a failed sign-out without hiding the round's own error", async () => {
        const r = recorder(signOutFails);
        const failure = new Error("Simplii GET: 403");
        const outcome = await finishRound(async () => {
            throw failure;
        }, r.options);
        expect(outcome.ok).toBe(false);
        expect(!outcome.ok && outcome.error).toBe(failure);
        expect(r.warnings).toHaveLength(1);
    });

    it("reports a session that had already ended as ended", async () => {
        const r = recorder(async () => "already-ended");
        const outcome = await finishRound(async () => undefined, r.options);
        expect(outcome.session).toEqual({ ended: true, how: "already-ended" });
        expect(r.warnings).toEqual([]);
    });

    it("still returns the result when the clean-up step throws", async () => {
        const outcome = await finishRound(async () => 1, {
            endSession: async () => "ended",
            afterEnd: () => {
                throw new Error("service worker gone");
            },
        });
        expect(outcome).toEqual({ ok: true, value: 1, session: { ended: true, how: "ended" } });
    });
});

describe("endSessionSafely", () => {
    it("never throws, even for a non-Error", async () => {
        expect(
            await endSessionSafely(async () => {
                throw "odd";
            }),
        ).toEqual({ ended: false, error: "unknown error" });
    });
});
