import { parseArgs } from "node:util";

/** Exit codes: 0 success, 1 failure (bad config, failed run), 2 bad command line. */
export const EXIT_OK = 0;
export const EXIT_FAILURE = 1;
export const EXIT_USAGE = 2;

export type Command =
    | { name: "run"; dryRun: boolean }
    | { name: "login" }
    | { name: "status" }
    | { name: "serve" };

export type ParsedCommandLine =
    | { kind: "command"; command: Command }
    | { kind: "help" }
    | { kind: "usage-error"; message: string };

export const USAGE = `Usage: bank-to-actual-importer <command> [options]

Commands:
  run            Import new transactions into Actual
    --dry-run      Fetch and show what would be imported; change nothing
  login          Sign in to Simplii in a browser window to register this device
  status         Show the result of the last run
  serve          Start the Control API (needs the api_key secret)
  help           Show this help

Options:
  -h, --help     Show this help`;

const HELP_OPTION = { help: { type: "boolean", short: "h" } } as const;

/** Parses the arguments after the script name, e.g. ["run", "--dry-run"]. Never throws. */
export function parseCommandLine(argv: readonly string[]): ParsedCommandLine {
    const [name, ...rest] = argv;

    if (name === undefined) {
        return { kind: "usage-error", message: "No command given." };
    }
    if (name === "help" || name === "--help" || name === "-h") {
        return { kind: "help" };
    }

    try {
        switch (name) {
            case "run": {
                const { values } = parseArgs({
                    args: [...rest],
                    options: { ...HELP_OPTION, "dry-run": { type: "boolean", default: false } },
                    strict: true,
                    allowPositionals: false,
                });
                if (values.help) return { kind: "help" };
                return { kind: "command", command: { name: "run", dryRun: values["dry-run"] } };
            }
            case "login":
            case "status":
            case "serve": {
                const { values } = parseArgs({ args: [...rest], options: HELP_OPTION, strict: true, allowPositionals: false });
                if (values.help) return { kind: "help" };
                return { kind: "command", command: { name } };
            }
            default:
                return { kind: "usage-error", message: `Unknown command "${name}".` };
        }
    } catch (error) {
        // parseArgs throws a TypeError for unknown options and unexpected arguments.
        return { kind: "usage-error", message: error instanceof Error ? error.message : String(error) };
    }
}
