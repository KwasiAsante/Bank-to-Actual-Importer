import { requireSecret } from "../config/secrets.js";
import { EXIT_FAILURE } from "./args.js";
import type { Command } from "./args.js";
import type { AppContext } from "./context.js";

/** A command handler returns the process exit code. */
export type CommandHandler<C extends Command = Command> = (ctx: AppContext, command: C) => Promise<number>;

export type CommandHandlers = {
    [N in Command["name"]]: CommandHandler<Extract<Command, { name: N }>>;
};

function notImplemented(ctx: AppContext, what: string, issue: string): number {
    ctx.logger.warn({ issue }, `${what} is not implemented yet`);
    return EXIT_FAILURE;
}

/** Stubs for now; each is replaced by the milestone that builds it. */
export const defaultHandlers: CommandHandlers = {
    // P1.3 (#25) adds --dry-run output; P1.6 (#46) wires the full run.
    run: async (ctx, { dryRun }) => notImplemented(ctx, dryRun ? "run --dry-run" : "run", dryRun ? "#25" : "#46"),
    // P1.2 (#14)
    login: async (ctx) => notImplemented(ctx, "login", "#14"),
    // P1.6 (#46)
    status: async (ctx) => notImplemented(ctx, "status", "#46"),
    // P1.7 (#47). The API key is required only for this command.
    serve: async (ctx) => {
        requireSecret(ctx.secrets, "apiKey");
        return notImplemented(ctx, "serve", "#47");
    },
};
