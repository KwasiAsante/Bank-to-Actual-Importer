/**
 * Development builds only: the spike for #32. How does Simplii's JSON API show a pending
 * Visa transaction, and what changes when it posts?
 *
 * Each check reads the Visa's last 10 days as Simplii sends them (no schema drops or
 * fails anything first) twice: as the importer asks (no `ccTransactionState`) and as
 * Simplii's own page asks (`ccTransactionState=both`, which includes pending rows; seen
 * Dec 31, 2026). It keeps per row of the second the fields #32 asks about, compares them with
 * the previous check: a pending row is looked for again by `id`, by `fitId` and by
 * amount. Ids are shown masked to their last 4 digits; whether two are equal is worked
 * out from the full values, which stay in this browser's storage only.
 */
import { describeIssues, SimpliiTransactionSchema } from "../../../src/shared/simplii-schemas.js";
import { maskDigits } from "../simplii-client.js";

export const PENDING_CHECK_KEY = "devPendingCheck";
export const MAX_CHECKS = 30;

/** One row, as much as #32 needs. Every value as Simplii sent it, or null when missing. */
export interface PendingRow {
    id: string | null;
    fitId: string | null;
    date: string | null;
    postedDate: string | null;
    /** As sent: true, false, or something else. */
    pendingIndicator: unknown;
    /** credit − debit in cents, or null when neither is a number. */
    cents: number | null;
    transactionType: string | null;
    /** Fields the importer reads that are null or missing on this row. */
    nullFields: string[];
    /** Where the shared schema would reject this row; empty when it accepts it. */
    schemaIssues: string;
}

export interface PendingCheck {
    takenAt: number;
    range: { from: string; to: string };
    /** Rows from the page's call (`ccTransactionState=both`). */
    rows: PendingRow[];
    /** The importer's call (no `ccTransactionState`): how many rows, and how many pending. */
    importerCall?: { rows: number; pending: number };
}

const IMPORTER_FIELDS = ["id", "fitId", "date", "postedDate", "debit", "credit", "transactionDescription", "descriptionLine1", "descriptionLine2", "descriptionLine3", "transactionType", "pendingIndicator"];

const str = (value: unknown) => (typeof value === "string" ? value : value == null ? null : String(value));
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

export function toPendingRow(raw: unknown): PendingRow {
    const row = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const credit = num(row.credit);
    const debit = num(row.debit);
    const parsed = SimpliiTransactionSchema.safeParse(raw);
    return {
        id: str(row.id),
        fitId: str(row.fitId),
        date: str(row.date),
        postedDate: str(row.postedDate),
        pendingIndicator: row.pendingIndicator,
        cents: credit === null && debit === null ? null : Math.round((credit ?? 0) * 100) - Math.round((debit ?? 0) * 100),
        transactionType: str(row.transactionType),
        nullFields: IMPORTER_FIELDS.filter((field) => row[field] === null || row[field] === undefined),
        schemaIssues: parsed.success ? "" : describeIssues(parsed.error),
    };
}

const isPending = (row: PendingRow) => row.pendingIndicator !== false;
const money = (cents: number | null) => (cents === null ? "?" : `${cents < 0 ? "-" : ""}$${(Math.abs(cents) / 100).toFixed(2)}`);
const masked = (value: string | null) => (value === null ? "null" : maskDigits(value));

function describeRow(row: PendingRow): string {
    const parts = [
        `${money(row.cents)}`,
        `date ${row.date ?? "null"}`,
        `posted ${row.postedDate ?? "null"}`,
        `pending ${JSON.stringify(row.pendingIndicator)}`,
        `id ${masked(row.id)}`,
        `fitId ${masked(row.fitId)}`,
        `type ${row.transactionType ?? "null"}`,
    ];
    if (row.nullFields.length > 0) parts.push(`null: ${row.nullFields.join(", ")}`);
    parts.push(row.schemaIssues ? `schema rejects: ${row.schemaIssues}` : "schema ok");
    return parts.join(" | ");
}

/** Where each of the previous check's pending rows is now. */
function follow(previous: PendingCheck, now: PendingCheck): string[] {
    const lines: string[] = [];
    for (const was of previous.rows.filter(isPending)) {
        const byId = now.rows.filter((r) => was.id !== null && r.id === was.id);
        const byFitId = now.rows.filter((r) => was.fitId !== null && r.fitId === was.fitId);
        const byAmount = now.rows.filter((r) => r.cents === was.cents);
        lines.push(`  was pending ${money(was.cents)} (id ${masked(was.id)}, fitId ${masked(was.fitId)}):`);
        lines.push(`    same id now: ${byId.length === 0 ? "none" : byId.map(describeRow).join("; ")}`);
        lines.push(`    same fitId now: ${was.fitId === null ? "(had none)" : byFitId.length === 0 ? "none" : byFitId.map(describeRow).join("; ")}`);
        lines.push(`    same amount now: ${byAmount.length === 0 ? "none" : byAmount.map(describeRow).join("; ")}`);
    }
    return lines;
}

/** The console text for a check, and a short label for the button. */
export function describeCheck(checks: readonly PendingCheck[]): { label: string; lines: string[] } {
    const now = checks.at(-1)!;
    const previous = checks.at(-2);
    const pending = now.rows.filter(isPending);
    const recent = now.rows.filter((r) => !isPending(r)).slice(-5);
    const lines = [
        `check ${checks.length} at ${new Date(now.takenAt).toLocaleString("en-CA")}, ${now.range.from} to ${now.range.to}: ${now.rows.length} rows, ${pending.length} pending (with ccTransactionState=both)`,
        ...(now.importerCall ? [`the importer's call (no ccTransactionState): ${now.importerCall.rows} rows, ${now.importerCall.pending} pending`] : []),
        ...(pending.length > 0 ? ["pending rows:", ...pending.map((r) => `  ${describeRow(r)}`)] : ["no pending rows"]),
        `latest posted rows (up to 5):`,
        ...recent.map((r) => `  ${describeRow(r)}`),
    ];
    if (previous) {
        const followed = follow(previous, now);
        lines.push(`since check ${checks.length - 1} (${new Date(previous.takenAt).toLocaleString("en-CA")}):`, ...(followed.length > 0 ? followed : ["  it had no pending rows"]));
    }
    return { label: `Pending: ${pending.length} now (check ${checks.length})`, lines };
}
