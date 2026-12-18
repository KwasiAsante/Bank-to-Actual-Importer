/**
 * Lists the owner's Simplii accounts and matches them to the sync plan by the last 4
 * digits of the account number (spec: Core logic step 4).
 *
 * Full account numbers stay in this module: what comes out is the last 4 digits, the
 * balance, and the hashed `id` the transactions call needs (which never leaves the
 * extension either).
 */
import { describeIssues, type SimpliiAccount, SimpliiAccountsResponseSchema } from "../../src/shared/simplii-schemas.js";
import { ENDPOINTS, type SimpliiClient, SimpliiResponseError } from "./simplii-client.js";

/** An account from the plan, found in Simplii and usable this round. */
export interface MatchedAccount {
    last4: string;
    /** Simplii's hashed account id, for the transactions call. Stays in the extension. */
    id: string;
    /** Dollars; null when Simplii shows none. */
    balance: number | null;
    category: string;
    subCategory: string;
}

export type AccountProblemReason =
    /** No Simplii account ends in these digits. */
    | "missing"
    /** More than one does, so the match would be a guess. */
    | "ambiguous"
    /** Simplii marks it DORMANT and refuses its transactions (422, code 0121). */
    | "dormant"
    /** It lacks the DOWNLOAD_TRANSACTIONS capability (e.g. the RRSP). */
    | "no-download";

export interface AccountProblem {
    last4: string;
    reason: AccountProblemReason;
}

/** One or more planned accounts can't be used: the round stops and the owner is alerted. */
export class AccountPlanError extends Error {
    override readonly name = "AccountPlanError";
    constructor(readonly problems: AccountProblem[]) {
        super(`Accounts in the plan can't be read from Simplii: ${problems.map((p) => `${p.last4} (${DESCRIBE[p.reason]})`).join(", ")}`);
    }
}

const DESCRIBE: Record<AccountProblemReason, string> = {
    missing: "not found in Simplii",
    ambiguous: "more than one Simplii account ends in these digits",
    dormant: "dormant: Simplii refuses its transactions",
    "no-download": "Simplii doesn't allow downloading its transactions",
};

/** The last 4 digits of an account or card number, ignoring masks and separators. */
export function last4Of(number: string): string {
    return number.replace(/\D/g, "").slice(-4);
}

/**
 * Matches planned accounts (by last 4 digits) to Simplii's accounts. Accounts not in
 * the plan are ignored. Returns every planned account as either matched or a problem.
 */
export function matchAccounts(accounts: SimpliiAccount[], planLast4: readonly string[]): { matched: MatchedAccount[]; problems: AccountProblem[] } {
    const matched: MatchedAccount[] = [];
    const problems: AccountProblem[] = [];

    for (const last4 of new Set(planLast4)) {
        const found = accounts.filter((account) => last4Of(account.number) === last4);
        const account = found[0];
        if (account === undefined) problems.push({ last4, reason: "missing" });
        else if (found.length > 1) problems.push({ last4, reason: "ambiguous" });
        else if (account.status === "DORMANT") problems.push({ last4, reason: "dormant" });
        else if (!account.capabilities.includes("DOWNLOAD_TRANSACTIONS")) problems.push({ last4, reason: "no-download" });
        else {
            matched.push({
                last4,
                id: account.id,
                balance: account.balance,
                category: account.categorization.category,
                subCategory: account.categorization.subCategory,
            });
        }
    }
    return { matched, problems };
}

/** Fetches and checks the accounts reply. Throws SimpliiResponseError if its shape changed. */
export async function fetchAccounts(simplii: SimpliiClient): Promise<SimpliiAccount[]> {
    const parsed = SimpliiAccountsResponseSchema.safeParse(await simplii.get(ENDPOINTS.accounts));
    if (!parsed.success) {
        throw new SimpliiResponseError(
            `Simplii GET ${ENDPOINTS.accounts}: the reply's shape changed (${describeIssues(parsed.error)})`,
            200,
            undefined,
            ENDPOINTS.accounts,
        );
    }
    return parsed.data.accounts;
}

/**
 * Lists the accounts in the plan, ready for the transactions calls.
 * @throws AccountPlanError when any planned account can't be used (the round stops).
 */
export async function listPlannedAccounts(simplii: SimpliiClient, planLast4: readonly string[]): Promise<MatchedAccount[]> {
    const { matched, problems } = matchAccounts(await fetchAccounts(simplii), planLast4);
    if (problems.length > 0) throw new AccountPlanError(problems);
    return matched;
}

/** A one-line summary per account for the log: last 4 digits, kind and status only. */
export function describeAccounts(accounts: SimpliiAccount[]): string[] {
    return accounts.map((account) => {
        const flags = [account.status ?? "?", account.capabilities.includes("DOWNLOAD_TRANSACTIONS") ? "downloadable" : "no download"];
        return `${last4Of(account.number)} ${account.categorization.category}/${account.categorization.subCategory} (${flags.join(", ")})`;
    });
}
