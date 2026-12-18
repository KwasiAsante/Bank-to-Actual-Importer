/**
 * Fetches an account's transactions for a date range from Simplii's JSON API, page by
 * page, split into windows by the plan's `chunk` setting (spec: Core logic steps 5–6).
 *
 * Every page is checked with the shared schema, which also drops fields the tool doesn't
 * use (such as `creditCardNumber`). Any error stops the fetch: no partial data is returned.
 */
import { describeIssues, type SimpliiTransaction, SimpliiTransactionsResponseSchema } from "../../src/shared/simplii-schemas.js";
import { ENDPOINTS, type SimpliiClient, SimpliiResponseError } from "./simplii-client.js";

export type Chunk = "weekly" | "all";

/** An inclusive date range, `YYYY-MM-DD`. */
export interface DateWindow {
    from: string;
    to: string;
}

export const PAGE_SIZE = 100;
/** A safety stop: 50 pages of 100 is far beyond 13 months of one account. */
export const MAX_PAGES = 50;

const DAY_MS = 86_400_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseDay(value: string, name: string): number {
    const time = ISO_DATE.test(value) ? Date.parse(`${value}T00:00:00Z`) : Number.NaN;
    if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) {
        throw new RangeError(`${name} must be a real date as YYYY-MM-DD, got "${value}"`);
    }
    return time;
}

const formatDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/**
 * Splits an inclusive range into windows: `weekly` gives back-to-back 7-day windows (the
 * last one may be shorter), `all` gives the whole range as one window.
 */
export function splitWindows(range: DateWindow, chunk: Chunk): DateWindow[] {
    const from = parseDay(range.from, "from");
    const to = parseDay(range.to, "to");
    if (from > to) throw new RangeError(`from (${range.from}) is after to (${range.to})`);
    if (chunk === "all") return [{ from: range.from, to: range.to }];

    const windows: DateWindow[] = [];
    for (let start = from; start <= to; start += 7 * DAY_MS) {
        windows.push({ from: formatDay(start), to: formatDay(Math.min(start + 6 * DAY_MS, to)) });
    }
    return windows;
}

/**
 * What identifies a transaction the same way in any query, for comparing two fetches.
 * Not the id: the Visa's ids are row indexes, so they change with the query.
 */
export function transactionKey(t: SimpliiTransaction): string {
    return JSON.stringify([t.date, t.debit, t.credit, t.runningBalance, t.fitId, t.transactionDescription, t.descriptionLine1, t.descriptionLine2, t.descriptionLine3]);
}

/** True when both lists hold the same transactions, in any order. */
export function sameTransactions(a: SimpliiTransaction[], b: SimpliiTransaction[]): boolean {
    const keys = (list: SimpliiTransaction[]) => JSON.stringify(list.map(transactionKey).sort());
    return keys(a) === keys(b);
}

export interface FetchResult {
    transactions: SimpliiTransaction[];
    /** Calls made, for the log. */
    pages: number;
}

/**
 * Fetches one window, following `meta.hasNext`; `offset` is the count received so far.
 * @throws SimpliiError (from the client) on any non-200; SimpliiResponseError when a page's
 *   shape changed, a page says there is more but is empty, or MAX_PAGES is reached.
 */
export async function fetchWindow(simplii: SimpliiClient, accountId: string, window: DateWindow): Promise<FetchResult> {
    const transactions: SimpliiTransaction[] = [];
    const path = ENDPOINTS.transactions;

    for (let page = 0; page < MAX_PAGES; page++) {
        // Step by what arrived, not by PAGE_SIZE, so a smaller page from Simplii can't skip rows.
        const body = await simplii.get(path, {
            accountId,
            filterBy: "range",
            fromDate: window.from,
            toDate: window.to,
            limit: PAGE_SIZE,
            offset: transactions.length,
            sortAsc: true,
            sortByField: "date",
        });
        const parsed = SimpliiTransactionsResponseSchema.safeParse(body);
        if (!parsed.success) {
            throw new SimpliiResponseError(`Simplii GET ${path}: the reply's shape changed (${describeIssues(parsed.error)})`, 200, undefined, path);
        }
        transactions.push(...parsed.data.transactions);
        if (!parsed.data.meta.hasNext) return { transactions, pages: page + 1 };
        if (parsed.data.transactions.length === 0) {
            throw new SimpliiResponseError(`Simplii GET ${path}: says there are more transactions but sent none (page ${page + 1})`, 200, undefined, path);
        }
    }
    throw new SimpliiResponseError(`Simplii GET ${path}: still more after ${MAX_PAGES} pages; stopping`, 200, undefined, path);
}

/** Fetches every window of the range, in date order. Stops at the first error. */
export async function fetchTransactions(simplii: SimpliiClient, accountId: string, range: DateWindow, chunk: Chunk): Promise<FetchResult> {
    const result: FetchResult = { transactions: [], pages: 0 };
    for (const window of splitWindows(range, chunk)) {
        const part = await fetchWindow(simplii, accountId, window);
        result.transactions.push(...part.transactions);
        result.pages += part.pages;
    }
    return result;
}
