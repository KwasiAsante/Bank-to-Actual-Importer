/**
 * Development builds only: which `descriptionLine1` texts are generic types (like
 * `POS PURCHASE`) rather than payees, for the payee rule (#27).
 *
 * A line-1 text is shown only when it looks generic: it appears on 2 or more rows that
 * have 2 or more different line 2s. Everything else (merchant names, people, one-off
 * texts) is only counted, never shown. Shown texts have long digit runs masked to their
 * last 4. Line 2 and line 3 are never shown, except to say how a blank one looks
 * (`""` or `" "`), which the masked samples hide.
 */
import { maskDigits } from "../simplii-client.js";
import type { SimpliiTransaction } from "../../../src/shared/simplii-schemas.js";

export interface LineTypeAccount {
    subCategory: string;
    rows: readonly Pick<SimpliiTransaction, "transactionType" | "descriptionLine1" | "descriptionLine2" | "descriptionLine3">[];
}

const trim = (value: string | null | undefined) => (value ?? "").trim();

/** How a blank line is sent: `null`, `""`, `" "`… (JSON so the spaces show). Undefined for text. */
function blankForm(value: string | null | undefined): string | undefined {
    if (value === undefined) return "missing";
    if (value === null) return "null";
    return value.trim() === "" ? JSON.stringify(value) : undefined;
}

function countForms(values: (string | null | undefined)[]): string {
    const forms = new Map<string, number>();
    let text = 0;
    for (const value of values) {
        const form = blankForm(value);
        if (form === undefined) text++;
        else forms.set(form, (forms.get(form) ?? 0) + 1);
    }
    const parts = [...forms].map(([form, n]) => `blank as ${form} ×${n}`);
    if (text > 0) parts.push(`text ×${text}`);
    return parts.join(", ");
}

/** One line per account type and transaction type, then the shown texts. */
export function describeLineTypes(accounts: readonly LineTypeAccount[]): string[] {
    const groups = new Map<string, LineTypeAccount["rows"][number][]>();
    for (const account of accounts) {
        for (const row of account.rows) {
            const key = `${account.subCategory} ${row.transactionType ?? "(no type)"}`;
            let list = groups.get(key);
            if (!list) groups.set(key, (list = []));
            list.push(row);
        }
    }

    const lines: string[] = [];
    for (const [key, rows] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
        const byLine1 = new Map<string, Set<string>>();
        const count = new Map<string, number>();
        for (const row of rows) {
            const line1 = trim(row.descriptionLine1);
            if (!byLine1.has(line1)) byLine1.set(line1, new Set());
            const line2 = trim(row.descriptionLine2);
            if (line2) byLine1.get(line1)!.add(line2);
            count.set(line1, (count.get(line1) ?? 0) + 1);
        }

        const shown: string[] = [];
        let hiddenTexts = 0;
        let hiddenRows = 0;
        for (const [line1, line2s] of byLine1) {
            const n = count.get(line1)!;
            if (line1 && n >= 2 && line2s.size >= 2) shown.push(`${JSON.stringify(maskDigits(line1))} ×${n} (${line2s.size} different line 2s)`);
            else {
                hiddenTexts++;
                hiddenRows += n;
            }
        }
        const hidden = hiddenTexts > 0 ? `${hiddenTexts} other line-1 text${hiddenTexts === 1 ? "" : "s"} not shown (${hiddenRows} row${hiddenRows === 1 ? "" : "s"})` : "";
        lines.push(`${key}: ${rows.length} rows`);
        for (const text of shown) lines.push(`  generic? ${text}`);
        if (hidden) lines.push(`  ${hidden}`);
        lines.push(`  line 2: ${countForms(rows.map((r) => r.descriptionLine2))}; line 3: ${countForms(rows.map((r) => r.descriptionLine3))}`);
    }
    return lines;
}
