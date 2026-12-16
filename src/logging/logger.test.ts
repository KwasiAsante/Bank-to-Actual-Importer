import { describe, expect, it } from "vitest";
import { createLogger } from "./logger.js";
import type { Env } from "../config/env.js";

const CARD = "4500123412341234";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.session-token-value";

/** A logger that writes into an array instead of stdout. */
function capture(level: Env["LOG_LEVEL"] = "trace") {
    const lines: string[] = [];
    const logger = createLogger({ level, destination: { write: (line: string) => lines.push(line) } });
    const output = () => lines.join("");
    const records = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    return { logger, output, records };
}

describe("createLogger", () => {
    it("writes JSON lines with the message", () => {
        const { logger, records } = capture();
        logger.info({ account: "7993" }, "import started");
        expect(records()[0]).toMatchObject({ level: 30, msg: "import started", account: "7993" });
    });

    it("respects the level from LOG_LEVEL", () => {
        const { logger, records } = capture("warn");
        logger.info("hidden");
        logger.warn("shown");
        expect(records().map((r) => r.msg)).toEqual(["shown"]);
    });

    // The acceptance criteria of #7: a 16-digit card and a token never appear in output.

    it("never prints a card number or token, wherever it is logged", () => {
        const { logger, output } = capture();

        logger.info({ card: CARD, token: TOKEN }, "object fields");
        logger.info({ headers: { "X-Auth-Token": TOKEN } }, "nested header");
        logger.info(`message with card ${CARD}`);
        logger.info("format args %s %s", CARD, TOKEN.length);
        logger.child({ card: CARD, sessionToken: TOKEN }).info("child bindings");
        logger.error(new Error(`sign-in failed for card ${CARD}`));
        logger.error({ err: new Error(`card ${CARD}`) }, "error under err");
        logger.error({ error: new Error(`card ${CARD}`) }, "error under error");

        const out = output();
        expect(out).not.toContain(CARD);
        expect(out).not.toContain(TOKEN);
        expect(out).toContain("****1234");
    });

    it("serializes errors under `error` as well as `err`", () => {
        const { logger, records } = capture();
        logger.error({ error: new Error("boom") }, "failed");
        expect(records()[0]?.error).toMatchObject({ type: "Error", message: "boom" });
    });

    it("keeps transaction IDs readable", () => {
        const { logger, records } = capture();
        logger.debug({ fitId: "202633406877590", id: "693331237" }, "transaction");
        expect(records()[0]).toMatchObject({ fitId: "202633406877590", id: "693331237" });
    });
});
