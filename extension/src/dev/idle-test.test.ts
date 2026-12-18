import { describe, expect, it } from "vitest";
import { SimpliiForbiddenError, SimpliiUnauthorizedError } from "../simplii-client.js";
import { clock, describeRecord, describeShape, type IdleDeps, type IdlePlan, type IdleRecord, parseIdlePlan, runIdleTest, simpliiPath } from "./idle-test.js";

describe("parseIdlePlan", () => {
    it.each([
        ["20", { minutes: 20 }],
        [" 25 / 5 ", { minutes: 25, refreshEvery: 5 }],
        ["0.5", { minutes: 0.5 }],
    ])("reads %j", (text, plan) => {
        expect(parseIdlePlan(text)).toEqual(plan);
    });

    it.each([[null], [""], ["abc"], ["0"], ["121"], ["10/10"], ["10/0"], ["-5"], ["20 min"]])("rejects %j", (text) => {
        expect(parseIdlePlan(text)).toBeUndefined();
    });
});

describe("clock", () => {
    it("shows mm:ss", () => {
        expect(clock(0)).toBe("00:00");
        expect(clock(61.9)).toBe("01:01");
        expect(clock(1500)).toBe("25:00");
    });
});

describe("describeShape", () => {
    it("shows key names and types, never string values", () => {
        const text = describeShape({ name: "Jane Example", card: "4500123412341234", active: true, list: [{ id: "x" }] });
        expect(text).toBe("{name: string, card: string, active: boolean, list: [{id: string}]}");
        expect(text).not.toContain("Jane");
        expect(text).not.toContain("4500");
    });

    it("shows numbers only for keys that look like times", () => {
        expect(describeShape({ sessionTimeout: 900, expiresIn: 600, balance: 1234.56 })).toBe("{sessionTimeout: 900, expiresIn: 600, balance: number}");
    });

    it("stops at two levels", () => {
        expect(describeShape({ a: { b: { c: 1 } } })).toBe("{a: {b: object}}");
    });
});

describe("simpliiPath", () => {
    it("keeps the path of a Simplii API call, without the query", () => {
        expect(simpliiPath("https://online.simplii.com/ebm-anp/api/v1/json/sessions?x=1")).toBe("/ebm-anp/api/v1/json/sessions");
    });

    it("masks long digit runs in the path", () => {
        expect(simpliiPath("https://online.simplii.com/ebm-ai/api/v1/accounts/4500123412341234")).toBe("/ebm-ai/api/v1/accounts/############1234");
    });

    it("ignores other origins, pages and bad URLs", () => {
        expect(simpliiPath("https://example.com/ebm-ai/x")).toBeUndefined();
        expect(simpliiPath("https://online.simplii.com/static/app.js")).toBeUndefined();
        expect(simpliiPath("not a url")).toBeUndefined();
    });
});

/** A fake clock: sleep moves time on at once. Records every call. */
function fakeDeps(options: { check?: () => Promise<unknown>; refresh?: () => Promise<unknown> } = {}) {
    let t = 1_000_000;
    const calls: { at: number; call: string }[] = [];
    const saves: IdleRecord[] = [];
    const elapsed = () => (t - 1_000_000) / 1000;
    const deps: IdleDeps = {
        now: () => t,
        sleep: async (ms) => void (t += ms),
        refresh: async () => (calls.push({ at: elapsed(), call: "refresh" }), (options.refresh ?? (async () => ({ timeout: 900 })))()),
        check: async () => (calls.push({ at: elapsed(), call: "check" }), (options.check ?? (async () => ({})))()),
        save: async (record) => void saves.push(structuredClone(record)),
        show: () => {},
    };
    const record = (plan: IdlePlan): IdleRecord => ({ plan, startedAt: t, lastSeen: 0, events: [] });
    return { deps, calls, saves, record };
}

describe("runIdleTest", () => {
    it("makes no call until the end, then checks once", async () => {
        const { deps, calls, record } = fakeDeps();
        const plan = { minutes: 20 };
        const result = await runIdleTest(plan, record(plan), deps);
        expect(result).toBe("ALIVE at 20:00");
        expect(calls).toEqual([{ at: 1200, call: "check" }]);
    });

    it("reports an ended session", async () => {
        const { deps, record } = fakeDeps({
            check: async () => {
                throw new SimpliiUnauthorizedError("ended", 401, undefined, "/x");
            },
        });
        const plan = { minutes: 1 };
        expect(await runIdleTest(plan, record(plan), deps)).toBe("ENDED (401) at 01:00");
    });

    it("reports any other failure with its status and code", async () => {
        const { deps, record } = fakeDeps({
            check: async () => {
                throw new SimpliiForbiddenError("no", 403, "api-precheck-fail", "/x");
            },
        });
        const plan = { minutes: 1 };
        expect(await runIdleTest(plan, record(plan), deps)).toBe("error 403 (api-precheck-fail) at 01:00");
    });

    it("refreshes on schedule, not at the end, and records the reply's shape", async () => {
        const { deps, calls, record } = fakeDeps();
        const plan = { minutes: 25, refreshEvery: 5 };
        const rec = record(plan);
        await runIdleTest(plan, rec, deps);
        expect(calls).toEqual([
            { at: 300, call: "refresh" },
            { at: 600, call: "refresh" },
            { at: 900, call: "refresh" },
            { at: 1200, call: "refresh" },
            { at: 1500, call: "check" },
        ]);
        expect(rec.events.filter((e) => e.what.startsWith("GET /sessions"))).toHaveLength(4);
        expect(rec.events[1]?.what).toBe("GET /sessions: ok {timeout: 900}");
    });

    it("records a failed refresh and goes on", async () => {
        const { deps, record } = fakeDeps({
            refresh: async () => {
                throw new SimpliiUnauthorizedError("ended", 401, undefined, "/x");
            },
        });
        const plan = { minutes: 10, refreshEvery: 5 };
        const rec = record(plan);
        await runIdleTest(plan, rec, deps);
        expect(rec.events.map((e) => e.what)).toContain("GET /sessions: ENDED (401)");
    });

    it("saves a heartbeat every 30 seconds, so an unfinished test shows how far it got", async () => {
        const { deps, saves, record } = fakeDeps();
        const plan = { minutes: 2 };
        await runIdleTest(plan, record(plan), deps);
        const beats = saves.filter((s) => s.result === undefined).map((s) => s.lastSeen);
        expect([...new Set(beats)]).toEqual([0, 30, 60, 90, 120]);
        expect(saves.at(-1)?.result).toBe("ALIVE at 02:00");
    });
});

describe("describeRecord", () => {
    it("lists the events of a finished test", () => {
        const text = describeRecord({
            plan: { minutes: 20 },
            startedAt: 0,
            lastSeen: 1200,
            events: [
                { at: 0, what: "started" },
                { at: 1200, what: "check (GET accounts): ALIVE at 20:00" },
            ],
            result: "ALIVE at 20:00",
        });
        expect(text).toMatch(/^idle test \(20 min\) started .*: ALIVE at 20:00\n {2}00:00 started\n {2}20:00 check/);
    });

    it("says when a test did not finish", () => {
        const text = describeRecord({
            plan: { minutes: 30, refreshEvery: 5 },
            startedAt: 0,
            lastSeen: 915,
            events: [{ at: 915, what: "page unloaded (navigated away or closed)" }],
        });
        expect(text).toContain("(30 min, refresh every 5 min)");
        expect(text).toContain("DID NOT FINISH: last seen at 15:15");
        expect(text).toContain("15:15 page unloaded");
    });
});
