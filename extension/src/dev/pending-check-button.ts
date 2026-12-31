/**
 * Development builds only: the button for the pending-Visa spike (#32). The comparison
 * is in pending-check.ts. Read-only: the same GET calls a round makes; the checks stay in
 * this browser's storage.
 */
import { fetchAccounts, last4Of } from "../accounts.js";
import { ENDPOINTS, type SimpliiClient } from "../simplii-client.js";
import { isNoTransactions } from "../transactions.js";
import { describeCheck, MAX_CHECKS, PENDING_CHECK_KEY, type PendingCheck, toPendingRow } from "./pending-check.js";

type AddButton = (label: string, slot: number, action: (show: (text: string) => void) => Promise<string>) => void;

const DAYS = 10;
const day = (d: Date) => d.toISOString().slice(0, 10);

async function load(): Promise<PendingCheck[]> {
    return ((await chrome.storage.local.get(PENDING_CHECK_KEY))[PENDING_CHECK_KEY] as PendingCheck[] | undefined) ?? [];
}

export async function addPendingCheckButton(simplii: SimpliiClient, addButton: AddButton, log: string): Promise<void> {
    const stored = await load();
    if (stored.length > 0) console.info(`${log} pending check: ${stored.length} checks saved; the last one:\n${describeCheck(stored).lines.join("\n")}`);

    addButton("Check pending Visa rows (dev)", 5, async (show) => {
        const cards = (await fetchAccounts(simplii)).filter((a) => a.categorization.subCategory === "CREDIT_CARD" && a.capabilities.includes("DOWNLOAD_TRANSACTIONS"));
        if (cards.length !== 1) return `Pending: found ${cards.length} credit cards, expected 1`;
        const card = cards[0]!;
        show(`Fetching ${last4Of(card.number)}…`);

        const today = new Date();
        const range = { from: day(new Date(today.getTime() - DAYS * 86_400_000)), to: day(today) };
        const fetchRows = async (extra: Record<string, string>): Promise<unknown[]> => {
            try {
                const reply = (await simplii.get(ENDPOINTS.transactions, {
                    accountId: card.id,
                    filterBy: "range",
                    fromDate: range.from,
                    toDate: range.to,
                    limit: 100,
                    offset: 0,
                    sortAsc: true,
                    sortByField: "date",
                    ...extra,
                })) as { transactions?: unknown };
                return Array.isArray(reply.transactions) ? reply.transactions : [];
            } catch (error) {
                if (isNoTransactions(error)) return [];
                throw error;
            }
        };
        const importerRows = (await fetchRows({})).map(toPendingRow);
        const pageRows = (await fetchRows({ ccTransactionState: "both" })).map(toPendingRow);
        const importerCall = { rows: importerRows.length, pending: importerRows.filter((r) => r.pendingIndicator !== false).length };

        const checks = [...(await load()), { takenAt: Date.now(), range, rows: pageRows, importerCall }].slice(-MAX_CHECKS);
        await chrome.storage.local.set({ [PENDING_CHECK_KEY]: checks });
        const { label, lines } = describeCheck(checks);
        console.info(`${log} pending check, Visa ${last4Of(card.number)}:\n${lines.join("\n")}`);
        return label;
    });
}
