import { describe, expect, it } from "vitest";
import { parseEnv } from "./env.js";

// The minimum valid environment: only the variables without a default.
// Each test changes one thing from this baseline.
const minimal = {
    ACTUAL_SERVER_URL: "http://actual:5006",
    ACTUAL_SYNC_ID: "1cfdbb80-6274-49bf-b0c2-737235a4c81f",
};

describe("parseEnv", () => {
    it("applies defaults for everything optional", () => {
        expect(parseEnv(minimal)).toEqual({
            ACTUAL_SERVER_URL: "http://actual:5006",
            ACTUAL_SYNC_ID: "1cfdbb80-6274-49bf-b0c2-737235a4c81f",
            ACTUAL_DATA_DIR: "./actual-data",
            CONFIG_PATH: "./config.yml",
            BROWSER_PROFILE_DIR: "./browser-profile",
            STATE_DIR: "./state",
            HOST: "127.0.0.1",
            PORT: 3000,
            LOG_LEVEL: "info",
        });
    });

    it("uses provided values and converts PORT to a number", () => {
        const env = parseEnv({
            ...minimal,
            ACTUAL_DATA_DIR: "/data/actual",
            CONFIG_PATH: "/app/config.yml",
            BROWSER_PROFILE_DIR: "/data/profile",
            STATE_DIR: "/data/state",
            HOST: "0.0.0.0",
            PORT: "8080",
            LOG_LEVEL: "debug",
        });
        expect(env.PORT).toBe(8080);
        expect(env.HOST).toBe("0.0.0.0");
        expect(env.LOG_LEVEL).toBe("debug");
        expect(env.STATE_DIR).toBe("/data/state");
    });

    it("ignores unrelated variables", () => {
        const env = parseEnv({ ...minimal, PATH: "/usr/bin", HOME: "/root" });
        expect(env).not.toHaveProperty("PATH");
    });

    // Blank values (KEY= in a .env file sets "")

    it("treats blank values as unset so defaults apply", () => {
        const env = parseEnv({ ...minimal, PORT: "", LOG_LEVEL: "  ", HOST: "" });
        expect(env.PORT).toBe(3000);
        expect(env.LOG_LEVEL).toBe("info");
        expect(env.HOST).toBe("127.0.0.1");
    });

    it("rejects a blank required value", () => {
        expect(() => parseEnv({ ...minimal, ACTUAL_SYNC_ID: "" })).toThrow(/ACTUAL_SYNC_ID/);
    });

    // Required variables

    it("rejects a missing ACTUAL_SERVER_URL", () => {
        expect(() => parseEnv({ ACTUAL_SYNC_ID: minimal.ACTUAL_SYNC_ID })).toThrow(/ACTUAL_SERVER_URL/);
    });

    it("rejects a missing ACTUAL_SYNC_ID", () => {
        expect(() => parseEnv({ ACTUAL_SERVER_URL: minimal.ACTUAL_SERVER_URL })).toThrow(/ACTUAL_SYNC_ID/);
    });

    // Invalid values

    it("rejects a non-http(s) ACTUAL_SERVER_URL", () => {
        expect(() => parseEnv({ ...minimal, ACTUAL_SERVER_URL: "ftp://actual" })).toThrow(/ACTUAL_SERVER_URL/);
        expect(() => parseEnv({ ...minimal, ACTUAL_SERVER_URL: "actual:5006" })).toThrow(/ACTUAL_SERVER_URL/);
    });

    it.each(["abc", "0", "65536", "30.5"])("rejects PORT=%s", (port) => {
        expect(() => parseEnv({ ...minimal, PORT: port })).toThrow(/PORT/);
    });

    it("rejects an unknown LOG_LEVEL", () => {
        expect(() => parseEnv({ ...minimal, LOG_LEVEL: "verbose" })).toThrow(/LOG_LEVEL/);
    });

    it("reports every problem in one error", () => {
        let message = "";
        try {
            parseEnv({ PORT: "abc", LOG_LEVEL: "verbose" });
        } catch (error) {
            message = (error as Error).message;
        }
        expect(message).toMatch(/^Invalid environment variables/);
        for (const name of ["ACTUAL_SERVER_URL", "ACTUAL_SYNC_ID", "PORT", "LOG_LEVEL"]) {
            expect(message).toContain(name);
        }
    });
});
