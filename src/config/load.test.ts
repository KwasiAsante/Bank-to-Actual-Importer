import { describe, it, expect } from "vitest";
import { parseConfig } from "./load.js";

// A complete, valid config. Each test changes one thing from this baseline,
// so a failure points at exactly that change.
const validYaml = `
banks:
  - name: simplii
    actualAccountId: "123"
    dateFormat: "MM/DD/YYYY"
    columns:
      date: "Date"
      description: "Transaction Details"
      fundsOut: "Funds Out"
      fundsIn: "Funds In"
`;

describe("parseConfig", () => {
    it("returns the parsed config for valid YAML", () => {
        const result = parseConfig(validYaml);
        expect(result.banks).toHaveLength(1);
        expect(result.banks[0]?.name).toBe("simplii");
        expect(result.banks[0]?.columns.fundsIn).toBe("Funds In");
    });

    it("rejects an unknown bank name", () => {
        const yaml = validYaml.replace("name: simplii", "name: sss");
        expect(() => parseConfig(yaml)).toThrow(/banks\[0\]\.name/);
    });

    it("rejects an empty bank name", () => {
        const yaml = validYaml.replace("name: simplii", 'name: ""');
        expect(() => parseConfig(yaml)).toThrow(/banks\[0\]\.name/);
    });

    it("rejects an empty actualAccountId", () => {
        const yaml = validYaml.replace('actualAccountId: "123"', 'actualAccountId: ""');
        expect(() => parseConfig(yaml)).toThrow(/actualAccountId/);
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

    it("rejects columns with the wrong type", () => {
        const yaml = `
banks:
  - name: simplii
    actualAccountId: "123"
    dateFormat: "MM/DD/YYYY"
    columns: 5
`;
        expect(() => parseConfig(yaml)).toThrow(/columns/);
    });

    it("rejects a missing required column", () => {
        const yaml = validYaml.replace('      fundsIn: "Funds In"\n', "");
        expect(() => parseConfig(yaml)).toThrow(/fundsIn/);
    });
});
