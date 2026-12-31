/**
 * Development builds only: the button for the payee rule (#27). Fetches the last 90 days
 * of every downloadable account and prints describeLineTypes to the console. Read-only:
 * the same GET calls a round makes. Nothing is stored or sent.
 */
import { fetchAccounts, last4Of, matchAccounts } from "../accounts.js";
import type { SimpliiClient } from "../simplii-client.js";
import { fetchTransactions } from "../transactions.js";
import { describeLineTypes, type LineTypeAccount } from "./line-types.js";

type AddButton = (label: string, slot: number, action: (show: (text: string) => void) => Promise<string>) => void;

const DAYS = 90;
const day = (d: Date) => d.toISOString().slice(0, 10);

export function addLineTypesButton(simplii: SimpliiClient, addButton: AddButton, log: string): void {
    addButton("List description types (dev)", 4, async (show) => {
        const today = new Date();
        const range = { from: day(new Date(today.getTime() - DAYS * 86_400_000)), to: day(today) };
        const all = await fetchAccounts(simplii);
        const { matched } = matchAccounts(all, all.map((account) => last4Of(account.number)));
        const accounts: LineTypeAccount[] = [];
        for (const account of matched) {
            show(`Fetching ${account.last4}…`);
            const { transactions } = await fetchTransactions(simplii, account.id, range, "all");
            accounts.push({ subCategory: account.subCategory, rows: transactions });
        }
        const lines = describeLineTypes(accounts);
        console.info(`${log} description types, ${range.from} to ${range.to} (${accounts.length} accounts). Only repeated line-1 texts are shown:\n${lines.join("\n")}`);
        return `Types: ${lines.filter((l) => l.includes("generic?")).length} shown, see console`;
    });
}
