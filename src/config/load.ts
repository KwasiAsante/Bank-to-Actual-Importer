import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { ConfigSchema, type Config } from "./schema.js";

export function parseConfig(text: string): Config {
    const result = ConfigSchema.safeParse(parse(text));
    if (!result.success) {
        throw new Error(`Invalid config:\n${z.prettifyError(result.error)}`);
    }
    return result.data;
}

export function loadConfig(path: string): Config {
    const text = readFileSync(path, "utf8");
    return parseConfig(text);
}
