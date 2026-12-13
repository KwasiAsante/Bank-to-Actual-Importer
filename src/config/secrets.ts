import { existsSync, readFileSync } from "node:fs";

export function readSecret(name: string, envVar: string, dir = "/run/secrets"): string {
    const path = `${dir}/${name}`;
    const exist = existsSync(path)
    if (exist) {
        let text = readFileSync(path, "utf-8")
        text = text.trim();
        return text;
    }
    else if (process.env[envVar] != null && process.env[envVar] != '') {
        return process.env[envVar]
    }
    else {
        throw new Error(`Secret "${name}" not found: no file at ${path} and ${envVar} is not set`)
    }
}