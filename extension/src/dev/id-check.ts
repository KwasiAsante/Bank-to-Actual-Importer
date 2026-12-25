/**
 * Development builds only: the spike for #31. Does the id that imported_id is built from
 * (`fitId` if present, else `id`) stay the same for the same transaction over days?
 *
 * The first check saves a snapshot of a fixed past range: for each account, each row's id
 * and a hash of its content (date, amounts, running balance, descriptions). Later checks
 * fetch the same range and match rows by that hash, so a changed id shows up as the same
 * content under another id. Only ids and hashes are kept, never descriptions or amounts.
 */
import { maskDigits } from "../simplii-client.js";
import type { SimpliiTransaction } from "../../../src/shared/simplii-schemas.js";
import { type DateWindow, transactionKey } from "../transactions.js";

export const ID_CHECK_KEY = "devIdCheck";

/** One row: the id imported_id would use, and a hash of everything else about it. */
export interface IdRow {
    idBasis: string;
    /** "fitId" or "id": which field idBasis came from. */
    from: "fitId" | "id";
    content: string;
}

export interface AccountRows {
    last4: string;
    subCategory: string;
    rows: IdRow[];
}

export interface IdSnapshot {
    /** Epoch ms. */
    takenAt: number;
    range: DateWindow;
    accounts: AccountRows[];
}

export interface IdCheckRecord {
    base: IdSnapshot;
    /** One line per later check. */
    history: string[];
}

const DAY_MS = 86_400_000;

/** The browser's local date as YYYY-MM-DD. */
function localDay(date: Date): string {
    return date.toLocaleDateString("en-CA");
}

/** A closed 30-day range ending a week ago, so nothing in it is still pending. */
export function baseRange(today: Date): DateWindow {
    return { from: localDay(new Date(today.getTime() - 37 * DAY_MS)), to: localDay(new Date(today.getTime() - 7 * DAY_MS)) };
}

/** SHA-256 of the row's content, first 16 hex characters. */
export async function contentHash(t: SimpliiTransaction): Promise<string> {
    const bytes = new TextEncoder().encode(transactionKey({ ...t, fitId: null }));
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.from(digest.subarray(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function toRows(transactions: SimpliiTransaction[]): Promise<IdRow[]> {
    return Promise.all(
        transactions.map(async (t) => ({
            idBasis: t.fitId ?? t.id,
            from: t.fitId ? ("fitId" as const) : ("id" as const),
            content: await contentHash(t),
        })),
    );
}

export interface AccountDiff {
    last4: string;
    subCategory: string;
    from: string;
    same: number;
    /** Same content, another id: [before, after]. */
    changed: [string, string][];
    /** In the base, not found now. */
    missing: number;
    /** Found now, not in the base. */
    added: number;
}

/** Groups ids by content hash; identical rows (same hash) keep their ids sorted. */
function byContent(rows: IdRow[]): Map<string, string[]> {
    const map = new Map<string, string[]>();
    for (const row of rows) map.set(row.content, [...(map.get(row.content) ?? []), row.idBasis]);
    for (const ids of map.values()) ids.sort();
    return map;
}

export function diffAccount(base: AccountRows, now: AccountRows): AccountDiff {
    const before = byContent(base.rows);
    const after = byContent(now.rows);
    const diff: AccountDiff = {
        last4: base.last4,
        subCategory: base.subCategory,
        from: [...new Set(base.rows.map((r) => r.from))].join("/") || "-",
        same: 0,
        changed: [],
        missing: 0,
        added: 0,
    };
    for (const [content, ids] of before) {
        const later = after.get(content) ?? [];
        const pairs = Math.min(ids.length, later.length);
        for (let i = 0; i < pairs; i++) {
            if (ids[i] === later[i]) diff.same++;
            else diff.changed.push([ids[i]!, later[i]!]);
        }
        diff.missing += ids.length - pairs;
        diff.added += Math.max(0, later.length - ids.length);
    }
    for (const [content, later] of after) if (!before.has(content)) diff.added += later.length;
    return diff;
}

/** Compares a later snapshot with the base, account by account. */
export function diffSnapshots(base: IdSnapshot, now: IdSnapshot): AccountDiff[] {
    return base.accounts.map((account) => {
        const current = now.accounts.find((a) => a.last4 === account.last4) ?? { ...account, rows: [] };
        return diffAccount(account, current);
    });
}

/** Ids may be long digit runs: show only their last 4. */
const show = (id: string) => maskDigits(id);

/** One line for the history, and the detail lines for the console. */
export function describeDiff(base: IdSnapshot, now: IdSnapshot, diffs: AccountDiff[]): { summary: string; lines: string[] } {
    const days = Math.round((now.takenAt - base.takenAt) / DAY_MS);
    const changed = diffs.reduce((n, d) => n + d.changed.length, 0);
    const same = diffs.reduce((n, d) => n + d.same, 0);
    const missing = diffs.reduce((n, d) => n + d.missing, 0);
    const added = diffs.reduce((n, d) => n + d.added, 0);
    const verdict = changed === 0 && missing === 0 && added === 0 ? "ALL SAME" : changed > 0 ? `${changed} CHANGED` : "rows differ";
    const summary = `${localDay(new Date(now.takenAt))} (day ${days}): ${verdict}; ${same} same, ${changed} changed, ${missing} missing, ${added} new`;
    const lines = diffs.map((d) => {
        const head = `  ${d.last4} ${d.subCategory} (by ${d.from}): ${d.same} same, ${d.changed.length} changed, ${d.missing} missing, ${d.added} new`;
        const pairs = d.changed.slice(0, 5).map(([a, b]) => `\n      ${show(a)} -> ${show(b)}`).join("");
        return head + pairs + (d.changed.length > 5 ? `\n      … ${d.changed.length - 5} more` : "");
    });
    return { summary, lines };
}
