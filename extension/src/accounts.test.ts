import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SimpliiAccountsResponseSchema } from "../../src/shared/simplii-schemas.js";
import { AccountPlanError, describeAccounts, fetchAccounts, last4Of, listPlannedAccounts, matchAccounts } from "./accounts.js";
import { type SimpliiClient, SimpliiResponseError } from "./simplii-client.js";

// The masked capture of Dec 18, 2026 (fixtures/README.md). Its accounts, by made-up last 4:
// 0001 chequing · 0002 savings · 0003 TFSA · 0004 USD savings, DORMANT · 0005 Visa
// 0006 line of credit · 0007 RRSP, no DOWNLOAD_TRANSACTIONS
const samples = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "fixtures", "simplii-samples.json"), "utf8")) as {
    accounts: unknown;
};
const reply = samples.accounts;
const accounts = SimpliiAccountsResponseSchema.parse(reply).accounts;

/** A client that answers the accounts call with `body`. */
function clientReturning(body: unknown): SimpliiClient & { calls: string[] } {
    const calls: string[] = [];
    return {
        calls,
        async get(path) {
            calls.push(path);
            return body;
        },
    };
}

describe("last4Of", () => {
    it("takes the last 4 digits, ignoring masks and separators", () => {
        expect(last4Of("######0001")).toBe("0001");
        expect(last4Of("4500 1234 5678 9012")).toBe("9012");
        expect(last4Of("12-3456")).toBe("3456");
    });
});

describe("matchAccounts", () => {
    it("matches the four imported accounts and ignores the rest", () => {
        const { matched, problems } = matchAccounts(accounts, ["0001", "0002", "0003", "0005"]);
        expect(problems).toEqual([]);
        expect(matched.map((a) => [a.last4, `${a.category}/${a.subCategory}`])).toEqual([
            ["0001", "DEPOSIT/CHEQUING"],
            ["0002", "DEPOSIT/SAVINGS"],
            ["0003", "REGISTERED_INVESTMENT/SAVINGS"],
            ["0005", "CREDIT/CREDIT_CARD"],
        ]);
    });

    it("carries the id and balance, but never the full number", () => {
        const { matched } = matchAccounts(accounts, ["0001"]);
        expect(matched[0]).toEqual({ last4: "0001", id: accounts[0]?.id, balance: 11.11, category: "DEPOSIT", subCategory: "CHEQUING" });
        expect(JSON.stringify(matched)).not.toContain("#");
        expect(matched[0]).not.toHaveProperty("number");
    });

    it("keeps a null balance as null", () => {
        const withNull = accounts.map((a) => (last4Of(a.number) === "0001" ? { ...a, balance: null } : a));
        expect(matchAccounts(withNull, ["0001"]).matched[0]?.balance).toBeNull();
    });

    it("reports missing, dormant and no-download accounts instead of matching them", () => {
        const { matched, problems } = matchAccounts(accounts, ["9999", "0004", "0007", "0001"]);
        expect(matched.map((a) => a.last4)).toEqual(["0001"]);
        expect(problems).toEqual([
            { last4: "9999", reason: "missing" },
            { last4: "0004", reason: "dormant" },
            { last4: "0007", reason: "no-download" },
        ]);
    });

    it("refuses to guess when two accounts end in the same digits", () => {
        const twin = { ...accounts[0]!, id: "other", number: "######0001" };
        expect(matchAccounts([...accounts, twin], ["0001"]).problems).toEqual([{ last4: "0001", reason: "ambiguous" }]);
    });

    it("lists a planned account once even if the plan repeats it", () => {
        expect(matchAccounts(accounts, ["0001", "0001"]).matched).toHaveLength(1);
    });
});

describe("fetchAccounts", () => {
    it("calls the accounts endpoint and returns the parsed accounts", async () => {
        const client = clientReturning(reply);
        expect(await fetchAccounts(client)).toHaveLength(7);
        expect(client.calls).toEqual(["/ebm-ai/api/v2/json/accounts"]);
    });

    it("turns a changed shape into a SimpliiResponseError naming paths, not values", async () => {
        const error = await fetchAccounts(clientReturning({ accounts: [{ number: "######0001" }] })).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(SimpliiResponseError);
        expect((error as Error).message).toContain("shape changed");
        expect((error as Error).message).toContain("accounts.0.id");
        expect((error as Error).message).not.toContain("######0001");
    });
});

describe("listPlannedAccounts", () => {
    it("returns the matched accounts when all are usable", async () => {
        const matched = await listPlannedAccounts(clientReturning(reply), ["0001", "0005"]);
        expect(matched.map((a) => a.last4)).toEqual(["0001", "0005"]);
    });

    it("stops with AccountPlanError listing every problem", async () => {
        const error = await listPlannedAccounts(clientReturning(reply), ["0001", "9999", "0004"]).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AccountPlanError);
        expect((error as AccountPlanError).problems.map((p) => p.reason)).toEqual(["missing", "dormant"]);
        expect((error as Error).message).toBe(
            "Accounts in the plan can't be read from Simplii: 9999 (not found in Simplii), 0004 (dormant: Simplii refuses its transactions)",
        );
    });
});

describe("describeAccounts", () => {
    it("shows last 4, kind and status only", () => {
        const lines = describeAccounts(accounts);
        expect(lines).toContain("0004 DEPOSIT/SAVINGS (DORMANT, downloadable)");
        expect(lines).toContain("0007 REGISTERED_INVESTMENT/SAVINGS (ACTIVE, no download)");
        expect(lines.join("\n")).not.toContain("#");
    });
});
