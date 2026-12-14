import { z } from "zod"

const AccountSchema = z.object({
    // Last 4 digits of the Simplii account number, as a quoted string ("0123").
    last4: z.string().regex(/^\d{4}$/, "must be exactly 4 digits"),
    // Name of the Actual account to import into.
    actualAccount: z.string().min(1),
});

const BankSchema = z.object({
    name: z.enum(["simplii", "cibc", "rbc", "neofinancial"]),
    // First-run start date, YYYY-MM-DD.
    startDate: z.iso.date(),
    // Days to re-fetch before the latest transaction already in Actual (default 7).
    overlapDays: z.number().int().min(0).default(7),
    // Where the bank sends the one-time verification code.
    otvcChannel: z.enum(["SMS", "EMAIL"]),
    accounts: z.array(AccountSchema).min(1),
}).superRefine((bank, ctx) => {
    // Two entries with the same last 4 digits would make the mapping ambiguous.
    const seen = new Set<string>();
    bank.accounts.forEach((account, i) => {
        if (seen.has(account.last4)) {
            ctx.addIssue({
                code: "custom",
                message: `duplicate account ${account.last4}`,
                path: ["accounts", i, "last4"],
            });
        }
        seen.add(account.last4);
    });
});

export const ConfigSchema = z.object({
    banks: z.array(BankSchema).min(1),
});

export type Config = z.infer<typeof ConfigSchema>;
