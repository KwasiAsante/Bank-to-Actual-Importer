/**
 * Development builds only: the button for the id-stability spike (#31). The comparison
 * itself is in id-check.ts. Read-only: the same GET calls a round makes.
 */
import { fetchAccounts, last4Of, matchAccounts } from "../accounts.js";
import type { SimpliiClient } from "../simplii-client.js";
import { fetchTransactions } from "../transactions.js";
import { type AccountRows, baseRange, describeDiff, diffSnapshots, ID_CHECK_KEY, type IdCheckRecord, type IdSnapshot, toRows } from "./id-check.js";

type AddButton = (label: string, slot: number, action: (show: (text: string) => void) => Promise<string>) => void;

/** Fetches the range for every downloadable account and keeps only ids and content hashes. */
async function snapshot(simplii: SimpliiClient, range: IdSnapshot["range"], show: (text: string) => void): Promise<IdSnapshot> {
    const all = await fetchAccounts(simplii);
    const { matched } = matchAccounts(all, all.map((account) => last4Of(account.number)));
    const accounts: AccountRows[] = [];
    for (const account of matched) {
        show(`Fetching ${account.last4}…`);
        const { transactions } = await fetchTransactions(simplii, account.id, range, "all");
        accounts.push({ last4: account.last4, subCategory: account.subCategory, rows: await toRows(transactions) });
    }
    return { takenAt: Date.now(), range, accounts };
}

export async function addIdCheckButton(simplii: SimpliiClient, addButton: AddButton, log: string): Promise<void> {
    const stored = (await chrome.storage.local.get(ID_CHECK_KEY))[ID_CHECK_KEY] as IdCheckRecord | undefined;
    if (stored) {
        const { from, to } = stored.base.range;
        console.info(`${log} id check: base taken ${new Date(stored.base.takenAt).toLocaleString("en-CA")} for ${from} to ${to}; checks so far:\n  ${stored.history.join("\n  ") || "(none)"}`);
    }

    addButton("Check transaction ids (dev)", 3, async (show) => {
        const record = (await chrome.storage.local.get(ID_CHECK_KEY))[ID_CHECK_KEY] as IdCheckRecord | undefined;
        if (!record) {
            const base = await snapshot(simplii, baseRange(new Date()), show);
            await chrome.storage.local.set({ [ID_CHECK_KEY]: { base, history: [] } satisfies IdCheckRecord });
            const rows = base.accounts.reduce((n, a) => n + a.rows.length, 0);
            console.info(
                `${log} id check: base saved for ${base.range.from} to ${base.range.to}: ${rows} rows in ${base.accounts.length} accounts ` +
                    `(${base.accounts.map((a) => `${a.last4}: ${a.rows.length}`).join(", ")}). Check again on later days.`,
            );
            return `Ids: base saved (${rows} rows)`;
        }

        const now = await snapshot(simplii, record.base.range, show);
        const { summary, lines } = describeDiff(record.base, now, diffSnapshots(record.base, now));
        record.history.push(summary);
        await chrome.storage.local.set({ [ID_CHECK_KEY]: record });
        console.info(`${log} id check ${summary}\n${lines.join("\n")}\n  all checks:\n  ${record.history.join("\n  ")}`);
        return `Ids: ${summary.split(": ")[1]?.split(";")[0] ?? "checked"}`;
    });
}
