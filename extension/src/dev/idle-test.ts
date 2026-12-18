/**
 * Development builds only: the spike for #17. How long does a Simplii session last with
 * no activity, and does GET /sessions extend it?
 *
 * Any call to Simplii is activity, so a test makes no call until its end (or only the
 * GET /sessions refreshes being tested), then one check: GET accounts, alive (200) or
 * ended (401). Two plain tests either side of the limit bracket the idle lifetime.
 *
 * Simplii's page may end the session on its own timer and leave the accounts app, which
 * stops this script. So the test keeps a small record in chrome.storage.local (times,
 * statuses and API paths only; never the token or any reply's values) and the next load
 * reports how far it got.
 */
import { maskDigits, SimpliiError, SimpliiUnauthorizedError } from "../simplii-client.js";

export const IDLE_RECORD_KEY = "devIdleTest";

/** `minutes` with no activity; with `refreshEvery`, a GET /sessions every so many minutes. */
export interface IdlePlan {
    minutes: number;
    refreshEvery?: number;
}

export interface IdleEvent {
    /** Seconds since the test started. */
    at: number;
    what: string;
}

export interface IdleRecord {
    plan: IdlePlan;
    /** Epoch ms. */
    startedAt: number;
    /** Seconds since start of the last heartbeat (local only, no call to Simplii). */
    lastSeen: number;
    events: IdleEvent[];
    /** Set when the test reaches its check. */
    result?: string;
}

/**
 * Reads the prompt's answer: "20" (wait 20 minutes) or "25/5" (25 minutes, GET /sessions
 * every 5). Returns undefined for anything else.
 */
export function parseIdlePlan(text: string | null): IdlePlan | undefined {
    const match = /^\s*(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?\s*$/.exec(text ?? "");
    if (!match) return undefined;
    const minutes = Number(match[1]);
    if (!(minutes > 0 && minutes <= 120)) return undefined;
    if (match[2] === undefined) return { minutes };
    const refreshEvery = Number(match[2]);
    if (!(refreshEvery > 0 && refreshEvery < minutes)) return undefined;
    return { minutes, refreshEvery };
}

/** mm:ss */
export function clock(seconds: number): string {
    const s = Math.max(0, Math.floor(seconds));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

const TIME_KEY = /time|expir|ttl|idle|duration|remain|valid|age/i;

/**
 * A reply's shape without its values: key names and types, and numbers only for keys
 * that look like times (a timeout or expiry is what this spike looks for). Strings are
 * never shown; they may hold names or numbers.
 */
export function describeShape(value: unknown, depth = 0): string {
    if (value === null) return "null";
    // An array shows its first item's shape and doesn't count as a level.
    if (Array.isArray(value)) return `[${value.length > 0 ? describeShape(value[0], depth) : ""}]`;
    if (typeof value !== "object") return typeof value;
    if (depth >= 2) return "object";
    const parts = Object.entries(value as Record<string, unknown>).map(([key, inner]) => {
        const name = maskDigits(key).slice(0, 40);
        const shown = typeof inner === "number" && TIME_KEY.test(key) ? String(inner) : describeShape(inner, depth + 1);
        return `${name}: ${shown}`;
    });
    return `{${parts.join(", ")}}`;
}

/** A Simplii API path from a resource URL, without its query; anything else gives undefined. */
export function simpliiPath(url: string): string | undefined {
    try {
        const { origin, pathname } = new URL(url);
        if (origin !== "https://online.simplii.com" || !pathname.startsWith("/ebm-")) return undefined;
        return maskDigits(pathname).slice(0, 100);
    } catch {
        return undefined;
    }
}

/** The calls a test makes, so it can be tested without Simplii or a browser. */
export interface IdleDeps {
    now: () => number;
    sleep: (ms: number) => Promise<void>;
    /** GET /sessions; returns its body. */
    refresh: () => Promise<unknown>;
    /** GET accounts: resolves if the session is alive. */
    check: () => Promise<unknown>;
    save: (record: IdleRecord) => Promise<void>;
    /** Shows the elapsed time, e.g. on the button. */
    show: (text: string) => void;
}

const HEARTBEAT_SECONDS = 30;

/** What a failed call says about the session. */
function outcome(error: unknown): string {
    if (error instanceof SimpliiUnauthorizedError) return "ENDED (401)";
    if (error instanceof SimpliiError) return `error ${error.status}${error.code ? ` (${error.code})` : ""}`;
    return `error (${error instanceof Error ? error.name : "unknown"})`;
}

/** Runs one test and returns its result line. The record is saved at every step. */
export async function runIdleTest(plan: IdlePlan, record: IdleRecord, deps: IdleDeps): Promise<string> {
    const elapsed = () => (deps.now() - record.startedAt) / 1000;
    const note = async (what: string) => {
        record.events.push({ at: Math.round(elapsed()), what });
        await deps.save(record);
    };
    const total = plan.minutes * 60;
    const label = plan.refreshEvery ? `Idle + refresh/${plan.refreshEvery}m` : "Idle";
    await note(`started: ${plan.minutes} min${plan.refreshEvery ? `, GET /sessions every ${plan.refreshEvery} min` : ", no calls"}`);

    let nextRefresh = plan.refreshEvery ? plan.refreshEvery * 60 : Infinity;
    let nextHeartbeat = HEARTBEAT_SECONDS;
    while (elapsed() < total) {
        await deps.sleep(1000);
        const now = elapsed();
        deps.show(`${label} ${clock(now)} / ${clock(total)} (dev)`);
        if (now >= nextHeartbeat) {
            record.lastSeen = Math.round(now);
            await deps.save(record);
            nextHeartbeat += HEARTBEAT_SECONDS;
        }
        if (now >= nextRefresh && now < total) {
            nextRefresh += (plan.refreshEvery ?? 0) * 60;
            try {
                const body = await deps.refresh();
                await note(`GET /sessions: ok ${describeShape(body)}`);
            } catch (error) {
                await note(`GET /sessions: ${outcome(error)}`);
            }
        }
    }

    let result: string;
    try {
        await deps.check();
        result = "ALIVE";
    } catch (error) {
        result = outcome(error);
    }
    record.result = `${result} at ${clock(elapsed())}`;
    record.lastSeen = Math.round(elapsed());
    await note(`check (GET accounts): ${record.result}`);
    return record.result;
}

/** A finished or unfinished record as console lines. */
export function describeRecord(record: IdleRecord): string {
    const when = new Date(record.startedAt).toLocaleString("en-CA");
    const plan = `${record.plan.minutes} min${record.plan.refreshEvery ? `, refresh every ${record.plan.refreshEvery} min` : ""}`;
    const head = record.result
        ? `idle test (${plan}) started ${when}: ${record.result}`
        : `idle test (${plan}) started ${when} DID NOT FINISH: last seen at ${clock(record.lastSeen)}`;
    return [head, ...record.events.map((event) => `  ${clock(event.at)} ${event.what}`)].join("\n");
}

