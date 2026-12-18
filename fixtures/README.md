# Test fixtures

`simplii-samples.json` holds masked Simplii replies captured on Dec 18, 2026 with the extension's
development build (#21). The **shapes are real**: field names, types, nulls, nesting, and which values
repeat. The **values are made up**:

| Kind | In the file |
| --- | --- |
| Card and account numbers | `#` plus a made-up last 4 |
| Ids | made-up values of the same length; short ones (the Visa's row index) kept |
| Dates | moved to January–April 2026, format kept |
| Descriptions, names, locations | `TEXT n` |
| Amounts and balances | made up, same sign and decimals |
| Categories, types, statuses, booleans | kept |

`src/shared/simplii-fixtures.test.ts` fails if any fixture here holds a card-length number, an unmasked
number field, free text, a token or a real-looking date.

To capture new samples: `npm run build:extension:dev`, load `extension/dist`, sign in to Simplii, click
**Save masked samples (dev)**, check the file, then rebuild with `npm run build:extension`.
