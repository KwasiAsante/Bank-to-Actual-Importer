import { describe, expect, it } from "vitest";
import { describeLineTypes } from "./line-types.js";

const r = (transactionType: string, descriptionLine1: string | null, descriptionLine2: string | null = " ", descriptionLine3: string | null = " ") => ({
    transactionType,
    descriptionLine1,
    descriptionLine2,
    descriptionLine3,
});

describe("describeLineTypes", () => {
    it("shows a line-1 text repeated with different line 2s, and only counts the rest", () => {
        const lines = describeLineTypes([
            {
                subCategory: "CHEQUING",
                rows: [r("POS", "POS PURCHASE", "TIM HORTONS 7625"), r("POS", "POS PURCHASE", "SHOPPERS DRUG MART"), r("POS", "JANE DOE CAFE", "X")],
            },
        ]);
        expect(lines).toEqual([
            "CHEQUING POS: 3 rows",
            '  generic? "POS PURCHASE" ×2 (2 different line 2s)',
            "  1 other line-1 text not shown (1 row)",
            "  line 2: text ×3; line 3: blank as \" \" ×3",
        ]);
        expect(lines.join("\n")).not.toContain("JANE DOE");
        expect(lines.join("\n")).not.toContain("TIM HORTONS");
    });

    it("never shows a text that repeats with the same line 2, or with none", () => {
        const lines = describeLineTypes([
            { subCategory: "SAVINGS", rows: [r("INT", "INTEREST"), r("INT", "INTEREST")] },
            { subCategory: "CREDIT_CARD", rows: [r("0012", "MY GYM", "TORONTO ON", ""), r("0012", "MY GYM", "TORONTO ON", "")] },
        ]).join("\n");
        expect(lines).not.toContain("INTEREST");
        expect(lines).not.toContain("MY GYM");
        expect(lines).not.toContain("TORONTO");
        expect(lines).toContain('line 3: blank as "" ×2');
    });

    it("groups by account type and transaction type, sorted, and masks long digit runs", () => {
        const lines = describeLineTypes([
            { subCategory: "CHEQUING", rows: [r("XFR", "TRANSFER 123456789", "A"), r("XFR", "TRANSFER 123456789", "B"), r("PAY", null, null, null)] },
        ]);
        expect(lines[0]).toBe("CHEQUING PAY: 1 rows");
        expect(lines[2]).toBe("  line 2: blank as null ×1; line 3: blank as null ×1");
        expect(lines).toContain('  generic? "TRANSFER #####6789" ×2 (2 different line 2s)');
        expect(lines.join("\n")).not.toContain("123456789");
    });
});
