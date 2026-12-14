import { describe, it, expect } from "vitest";
import { parseConfig } from "./load.js";

// A complete, valid config. Each test changes one thing from this baseline,
// so a failure points at exactly that change.
const validYaml = `
banks:
  - name: simplii
    startDate: "2026-01-01"
    overlapDays: 7
    otvcChannel: SMS
    accounts:
      - last4: "7993"
        actualAccount: "Chequing"
      - last4: "1234"
        actualAccount: "Visa"
`;

describe("parseConfig", () => {
    it("returns the parsed config for valid YAML", () => {
        const result = parseConfig(validYaml);
        expect(result.banks).toHaveLength(1);
        const bank = result.banks[0];
        expect(bank?.name).toBe("simplii");
        expect(bank?.startDate).toBe("2026-01-01");
        expect(bank?.overlapDays).toBe(7);
        expect(bank?.otvcChannel).toBe("SMS");
        expect(bank?.accounts).toEqual([
            { last4: "7993", actualAccount: "Chequing" },
            { last4: "1234", actualAccount: "Visa" },
        ]);
    });

    // Bank name

    it("rejects an unknown bank name", () => {
        const yaml = validYaml.replace("name: simplii", "name: sss");
        expect(() => parseConfig(yaml)).toThrow(/banks\[0\]\.name/);
    });

    it("rejects an empty bank name", () => {
        const yaml = validYaml.replace("name: simplii", 'name: ""');
        expect(() => parseConfig(yaml)).toThrow(/banks\[0\]\.name/);
    });

    // Start date

    it("rejects a start date that is not YYYY-MM-DD", () => {
        const yaml = validYaml.replace('startDate: "2026-01-01"', 'startDate: "01/01/2026"');
        expect(() => parseConfig(yaml)).toThrow(/startDate/);
    });

    it("rejects an impossible start date", () => {
        const yaml = validYaml.replace('startDate: "2026-01-01"', 'startDate: "2026-02-30"');
        expect(() => parseConfig(yaml)).toThrow(/startDate/);
    });

    it("accepts an unquoted start date (YAML 1.2 keeps it as a string)", () => {
        const yaml = validYaml.replace('startDate: "2026-01-01"', "startDate: 2026-01-01");
        expect(parseConfig(yaml).banks[0]?.startDate).toBe("2026-01-01");
    });

    // Overlap days

    it("defaults overlap days to 7 when missing", () => {
        const yaml = validYaml.replace("    overlapDays: 7\n", "");
        expect(yaml).not.toContain("overlapDays");
        expect(parseConfig(yaml).banks[0]?.overlapDays).toBe(7);
    });

    it("accepts zero overlap days", () => {
        const yaml = validYaml.replace("overlapDays: 7", "overlapDays: 0");
        expect(parseConfig(yaml).banks[0]?.overlapDays).toBe(0);
    });

    it("rejects negative overlap days", () => {
        const yaml = validYaml.replace("overlapDays: 7", "overlapDays: -1");
        expect(() => parseConfig(yaml)).toThrow(/overlapDays/);
    });

    it("rejects fractional overlap days", () => {
        const yaml = validYaml.replace("overlapDays: 7", "overlapDays: 1.5");
        expect(() => parseConfig(yaml)).toThrow(/overlapDays/);
    });

    it("rejects overlap days given as a string", () => {
        const yaml = validYaml.replace("overlapDays: 7", 'overlapDays: "7"');
        expect(() => parseConfig(yaml)).toThrow(/overlapDays/);
    });

    // Code channel

    it("accepts EMAIL as the code channel", () => {
        const yaml = validYaml.replace("otvcChannel: SMS", "otvcChannel: EMAIL");
        expect(parseConfig(yaml).banks[0]?.otvcChannel).toBe("EMAIL");
    });

    it("rejects an unknown code channel", () => {
        const yaml = validYaml.replace("otvcChannel: SMS", "otvcChannel: PIGEON");
        expect(() => parseConfig(yaml)).toThrow(/otvcChannel/);
    });

    // Accounts

    it("rejects an empty accounts list", () => {
        const yaml = `
banks:
  - name: simplii
    startDate: "2026-01-01"
    overlapDays: 7
    otvcChannel: SMS
    accounts: []
`;
        expect(() => parseConfig(yaml)).toThrow(/accounts/);
    });

    it("rejects a last4 that is not 4 digits", () => {
        const yaml = validYaml.replace('last4: "7993"', 'last4: "799"');
        expect(() => parseConfig(yaml)).toThrow(/accounts\[0\]\.last4/);
    });

    it("rejects an unquoted last4 (YAML would read it as a number)", () => {
        const yaml = validYaml.replace('last4: "7993"', "last4: 7993");
        expect(() => parseConfig(yaml)).toThrow(/accounts\[0\]\.last4/);
    });

    it("rejects an empty actualAccount", () => {
        const yaml = validYaml.replace('actualAccount: "Chequing"', 'actualAccount: ""');
        expect(() => parseConfig(yaml)).toThrow(/accounts\[0\]\.actualAccount/);
    });

    it("rejects two accounts with the same last4", () => {
        const yaml = validYaml.replace('last4: "1234"', 'last4: "7993"');
        expect(() => parseConfig(yaml)).toThrow(/duplicate account 7993/);
    });

    // Whole file

    it("rejects a missing required field", () => {
        const yaml = validYaml.replace("    otvcChannel: SMS\n", "");
        expect(() => parseConfig(yaml)).toThrow(/otvcChannel/);
    });

    it("rejects a config with no banks key", () => {
        expect(() => parseConfig("foo: 1")).toThrow(/banks/);
    });

    it("rejects an empty file", () => {
        expect(() => parseConfig("")).toThrow(/Invalid config/);
    });

    it("rejects an empty banks list", () => {
        expect(() => parseConfig("banks: []")).toThrow(/banks/);
    });
});
