/**
 * Development builds only: a button on Simplii's accounts page that saves masked
 * sample replies as a JSON file, for test fixtures (#21). Nothing is sent anywhere;
 * the file goes to the browser's downloads, and the owner checks it before it is
 * committed. Read-only: the same GET calls the page makes.
 */
import type { SimpliiClient } from "../simplii-client.js";
import { ENDPOINTS, SimpliiError } from "../simplii-client.js";
import { Sanitizer } from "./sanitize.js";

/** Windows to try, longest first: a refusal (e.g. 422) moves on to the next. */
const WINDOWS = [90, 30, 7];
const MAX_TRANSACTIONS = 25;

interface RawAccount {
    id?: unknown;
    capabilities?: unknown;
    categorization?: { category?: unknown; subCategory?: unknown };
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Fetches the replies, masks them, and returns the fixture file's content. */
export async function captureSamples(simplii: SimpliiClient, today = new Date()): Promise<string> {
    const accountsReply = (await simplii.get(ENDPOINTS.accounts)) as { accounts?: RawAccount[] };
    const accounts = Array.isArray(accountsReply.accounts) ? accountsReply.accounts : [];

    const transactions: Record<string, unknown> = {};
    const kinds = new Map<string, number>();

    for (const account of accounts) {
        const downloadable = Array.isArray(account.capabilities) && account.capabilities.includes("DOWNLOAD_TRANSACTIONS");
        if (!downloadable || typeof account.id !== "string") continue;
        // Plain labels: the category goes inside the entry, in fields the sanitizer keeps.
        const label = `account ${kinds.size + 1}`;
        kinds.set(label, kinds.size + 1);

        // Refusals are recorded (status and Simplii's code only), so the fixture also shows what Simplii rejects.
        const refusals: { windowDays: number; httpStatus: number; code: string | null }[] = [];
        let entry: Record<string, unknown> | undefined;
        for (const days of WINDOWS) {
            try {
                const reply = (await simplii.get(ENDPOINTS.transactions, {
                    accountId: account.id,
                    filterBy: "range",
                    fromDate: day(new Date(today.getTime() - days * 86_400_000)),
                    toDate: day(today),
                    limit: 100,
                    offset: 0,
                    sortAsc: true,
                    sortByField: "date",
                })) as { transactions?: unknown[]; meta?: unknown };
                const list = Array.isArray(reply.transactions) ? reply.transactions : [];
                entry = { ...reply, transactions: list.slice(0, MAX_TRANSACTIONS), _receivedCount: list.length, windowDays: days };
                break;
            } catch (error) {
                if (!(error instanceof SimpliiError)) throw error;
                refusals.push({ windowDays: days, httpStatus: error.status, code: error.code ?? null });
            }
        }
        transactions[label] = {
            category: account.categorization?.category ?? null,
            subCategory: account.categorization?.subCategory ?? null,
            ...(entry ?? { transactions: null }),
            refusals,
        };
    }

    // One sanitizer for everything, so an account's id and its transactions' accountId still match.
    const sanitizer = new Sanitizer();
    const masked = {
        _about: `Masked Simplii replies (#21): shapes are real, values are made up. Transactions: up to ${MAX_TRANSACTIONS} per account, from the longest window Simplii accepted (${WINDOWS.join(", ")} days).`,
        ...(sanitizer.run({ accounts: accountsReply, transactions }) as object),
    };
    sanitizer.assertNoLeaks(masked);
    return JSON.stringify(masked, null, 2) + "\n";
}

/** Adds the button. Development builds only. */
export function addCaptureButton(simplii: SimpliiClient, log: string): void {
    const button = document.createElement("button");
    button.textContent = "Save masked samples (dev)";
    button.style.cssText =
        "position:fixed;right:12px;bottom:12px;z-index:2147483647;padding:8px 12px;font:13px system-ui;" +
        "background:#1f2328;color:#fff;border:0;border-radius:6px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)";
    button.addEventListener("click", () => {
        void (async () => {
            button.disabled = true;
            button.textContent = "Saving…";
            try {
                const content = await captureSamples(simplii);
                const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
                const link = document.createElement("a");
                link.href = url;
                link.download = "simplii-samples.json";
                link.click();
                setTimeout(() => URL.revokeObjectURL(url), 10_000);
                button.textContent = "Saved to Downloads";
                console.info(`${log} masked samples saved as simplii-samples.json`);
            } catch (error) {
                button.textContent = "Failed: see console";
                console.warn(`${log} capture failed: ${error instanceof Error ? error.message : "unknown error"}`);
            } finally {
                button.disabled = false;
            }
        })();
    });
    document.documentElement.append(button);
}
