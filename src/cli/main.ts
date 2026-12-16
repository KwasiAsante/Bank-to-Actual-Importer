import { maskDigitRuns } from "../logging/mask.js";
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE, parseCommandLine, USAGE } from "./args.js";
import { defaultHandlers, type CommandHandlers } from "./commands.js";
import { loadContext, type AppContext, type ContextSources } from "./context.js";

export interface CliIO extends ContextSources {
    stdout: (text: string) => void;
    stderr: (text: string) => void;
}

function messageOf(error: unknown): string {
    // Only the message: no stack trace. Masked in case it quotes a card or account number.
    return maskDigitRuns(error instanceof Error ? error.message : String(error));
}

/** Runs one CLI invocation and returns the exit code. Never throws. */
export async function main(argv: readonly string[], io: CliIO, handlers: CommandHandlers = defaultHandlers): Promise<number> {
    const parsed = parseCommandLine(argv);
    if (parsed.kind === "help") {
        io.stdout(`${USAGE}\n`);
        return EXIT_OK;
    }
    if (parsed.kind === "usage-error") {
        io.stderr(`${parsed.message}\n\n${USAGE}\n`);
        return EXIT_USAGE;
    }

    let ctx: AppContext;
    try {
        ctx = loadContext(io);
    } catch (error) {
        io.stderr(`Startup failed: ${messageOf(error)}\n`);
        return EXIT_FAILURE;
    }

    const { command } = parsed;
    try {
        switch (command.name) {
            case "run":
                return await handlers.run(ctx, command);
            case "login":
                return await handlers.login(ctx, command);
            case "status":
                return await handlers.status(ctx, command);
            case "serve":
                return await handlers.serve(ctx, command);
        }
    } catch (error) {
        ctx.logger.error({ err: error, command: command.name }, "command failed");
        io.stderr(`${command.name} failed: ${messageOf(error)}\n`);
        return EXIT_FAILURE;
    }
}
