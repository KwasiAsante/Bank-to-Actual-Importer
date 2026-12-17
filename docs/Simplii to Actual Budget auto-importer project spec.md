# Simplii to Actual Budget auto-importer: project spec

Dec 13, 2026 · updated Dec 16, 2026 · @Kwasi ASante

## Overview

A self-hosted importer that pulls new Simplii Financial transactions for each account into a self-hosted Actual Budget, and alerts the owner the moment anything fails. The owner signs in to Simplii in their own Chrome; a small companion Chrome extension then reads the transactions from Simplii's JSON API and hands them to the importer service, which imports them into Actual. It replaces a 12-step manual routine (download QFX week by week, import by hand) and SimpleFIN, which costs $15/year and fails silently when its bank connection expires.

### Goals

- Import every new posted transaction for the chequing, savings, TFSA and Visa accounts with one manual step: signing in to Simplii. The $0 line of credit and the dormant USD savings are skipped in v1.
- Never create duplicates, even when date windows overlap or a run is repeated.
- Catch up automatically after downtime (up to the 13 months Simplii keeps).
- Alert by phone push on any failure, and when it is time to sign in.
- Bank credentials never leave the owner's browser: the importer never sees the card number or password.

### Out of scope for phase 1

- Other banks and a web UI: planned after phase 1 (see Phases). Multi-user support: not planned.
- Pending (unposted) transactions.
- Writing anything to Simplii: the tool is read-only.
- Automated sign-in: ruled out (see Recon update, Dec 16, 2026).

**How it will be built:** Claude implements each issue on a branch and opens a pull request; the owner reviews and merges.

## Recon findings: Simplii web API

Simplii's online banking is a single-page app over a JSON API on `https://online.simplii.com`, the same platform CIBC uses. Recon on Dec 13, 2026 found that, once signed in, accounts and transactions can be read from that API directly; only sign-in and the QFX file download need a real browser. The Dec 16 tests below correct the token and headers, and show that sign-in must happen in a normal browser.

**Common headers** for authenticated JSON calls (corrected Dec 16, 2026: these are the headers the accounts page itself sends, and the only set that has been seen to work):

| Header | Value |
| --- | --- |
| `x-auth-token` | the session token: `JSON.parse(sessionStorage['ebanking:session_token'])`. The stored value is a JSON-encoded string, quote marks included; sending it unparsed returns **403** `api-precheck-fail`. |
| `accept` | `application/json` |
| `accept-language` | `en` |
| `brand` | `pcf` |
| `client-type` | `DEFAULT_WEB` |

No `content-type` on GET requests. The Dec 13 notes listed `application/vnd.api+json` for `Accept`/`Content-Type` and `default_web` for `Client-Type`; calls with those values failed on Dec 16 (403 `api-precheck-fail`, together with the unparsed token, so which value matters was not isolated).

### Endpoints observed

| Step | Method and path | Notes |
| --- | --- | --- |
| Sign in | POST `/ebm-anp/api/v1/json/sessions` | Body `{card, password, profilingId}`, header `WWW-Authenticate: CardAndPassword`. Returned **401** when a code was required, with body `{entitlements: ["CHOOSE_OTVC_CHANNEL"], deliveryChannels: [...], transactionId, segment}`. Returned **403** to every browser started with remote debugging (see Recon update). |
| Choose code channel | POST `/ebm-anp/api/v2/json/otvcchannel` | `{transactionId, deliveryChannel}`. Channels offered on Dec 16: `SMS`, `PUSH` (approve in the Simplii app), `VOICE`. Email is no longer offered. |
| Submit code | POST `/ebm-anp/api/v1/json/validateOtvc` | `{transactionId, channelType, otvc}`. |
| Refresh session | GET `/ebm-anp/api/v1/json/sessions` | Keeps the session alive; sign-out is DELETE on the same path. |
| List accounts | GET `/ebm-ai/api/v2/json/accounts` | Body `{accounts: [...]}`. Fields: `id` (hashed), `number`, `nickname`, `capabilities`, `categorization`, `availableFunds`, `totalPendingAmount`, `balance`, `transit`, `status`, `displayAttributes`, `currency`, `legalEntity`, `openDate`, `details`, `external`. |
| List transactions | GET `/ebm-ai/api/v1/json/transactions?accountId=&filterBy=range&fromDate=YYYY-MM-DD&toDate=YYYY-MM-DD&limit=100&offset=0&sortAsc=true&sortByField=date` | Body `{transactions: [...], meta: {hasNext}}`; pages of 100. Works from inside the signed-in page (extension content script, Dec 16): 82 chequing transactions for 30 days in one page. |
| Request QFX/CSV | POST `/ebm-ai/api/v1/json/downloadTransactions` | `{downloadTransaction:{accountId, criteria:"DATE_RANGE", format:"QUICKEN" or "CSV", fromDate, toDate}}` → 201 with `fileUri`. Not used: the JSON API replaces it. |
| Fetch file | POST `/ebm-ai/api/v1/json/downloadTransactions/file/{fileUri}?eb-target-site={token prefix}` | Form field `X-Auth-Token`. Returned **500 (code 0001)** to every script attempt; **200** only to the page's own hidden-form submit. Not used. |

After sign-in the accounts page is a separate app at `/ebm-resources/public/simplii/online-banking/accounts/client/index.html`. It also calls `/ebm-anp/api/v1/json/clientProperties/online`, `/ebm-anp/api/v1/profile/json/userProfiles`, `/ebm-anp/api/v2/json/customers`, `/ebm-ros/api/v2/json/features`, `/ebm-anp/api/v1/json/preferences/privacy`, `/ebm-cai/api/v1/json/action-items` and `/ebm-anp/api/v1/profile/json/userPreferences`; the importer needs none of them.

### Accounts and download support

| Account | Category | Can download | Note |
| --- | --- | --- | --- |
| No Fee Chequing | DEPOSIT / CHEQUING | Yes | Main spending account |
| High Interest Savings | DEPOSIT / SAVINGS | Yes | |
| Tax-Free Savings (TFSA) | REGISTERED\_INVESTMENT / SAVINGS | Yes | |
| Cash Back Visa | CREDIT / CREDIT\_CARD | Yes | |
| Personal Line of Credit | CREDIT / PERSONAL\_LINE\_CREDIT | Yes | $0 balance |
| USD Savings | DEPOSIT / SAVINGS | Yes | Dormant: balance unavailable |
| RRSP Savings | REGISTERED\_INVESTMENT / SAVINGS | **No** | Lacks the `DOWNLOAD_TRANSACTIONS` capability |

Category names as the API returned them on Dec 16, 2026 (the Dec 13 notes shortened two of them).

### Other facts

- A one-time verification code was required at this sign-in, from a browser profile Simplii had not seen before.
- Sign-in sends a `profilingId`, and the app loads a script from an obfuscated path: signs of device fingerprinting or bot detection (identified Dec 16: see below).
- Simplii keeps up to 13 months of history.
- The download page also offers "All since last download" (`LAST_DOWNLOAD`), which relies on state kept by Simplii; the tool should not depend on it.

### Recon update, Dec 16, 2026: sign-in needs a normal browser

Simplii's sign-on page runs two security systems, both visible in the public page:

- **Akamai Bot Manager:** the server sets the `_abck` and `bm_sz` cookies and the page loads a script from an obfuscated path.
- **ThreatMetrix device profiling:** `tm.js` loads a profiling script from `w-profiling.simplii.com` (`online-metrix.net`); the `profilingId` sent at sign-in is most likely its session ID.

The owner signed in by hand, with the same card and password, in each of these browsers:

| Browser | POST `/sessions` |
| --- | --- |
| Playwright's Chromium (Playwright adds `--remote-debugging-pipe` and test switches) | **403**, then the page crashes |
| Google Chrome started with `--remote-debugging-port`, fresh profile, nothing connected | **403** |
| Google Chrome, fresh profile, no switches | **401**, then the normal code page |
| Google Chrome, Guest window | **401**, then the normal code page |
| Google Chrome, own profile with an unpacked extension installed | **401**, code page, signed in |

Playwright always drives Chromium through the DevTools (remote debugging) protocol, so it cannot be in the browser at sign-in. Getting past this would mean disguising automation from the bank's security, which is ruled out: it is likely against Simplii's terms and risks the account being locked. A normal Chrome with an ordinary extension is accepted, and the extension can then read accounts and transactions from inside the signed-in page. That is the design below.

Headless Chromium is refused earlier still: loading the sign-on page fails with `net::ERR_HTTP2_PROTOCOL_ERROR`.

Note for the owner's network: a DNS blocker was refusing `w-profiling.simplii.com`. Sign-in still worked, but blocking the bank's own fraud check can make sign-ins look riskier; allow that host.

## Data formats and transaction IDs

The JSON transactions API is the only data source: it returned exactly the same 110 chequing transactions for Nov 1–Dec 13, 2026 as the QFX file, with no file to download. The QFX format is kept below for cross-checks only.

**JSON transaction record** (fields the importer uses)

| Field | Example | Use in Actual |
| --- | --- | --- |
| `id` | `"693331237"`, `"-830392344"` | `imported_id` for deposit accounts |
| `fitId` | `"202633406877590"` (Visa); `null` (chequing) | `imported_id` for the Visa |
| `date`, `postedDate` | `2026-12-03T00:00:00-05:00` | `date` = `postedDate` (Visa `date` can be a day earlier) |
| `debit`, `credit` | `30.75`, `null` | `amount` = credit − debit, in cents |
| `descriptionLine1/2/3` | `POS PURCHASE`, `TIM HORTONS 7625` | `payee_name` from line 2 when line 1 is a generic type, else line 1 |
| `transactionDescription` | full text | `notes` |
| `transactionType` | `POS`, `XFR`, `PAY` | rules and transfer detection |
| `pendingIndicator` | `false` | skip `true` (v1) |
| `runningBalance` | `9768.72` | balance check after import |

The full field list seen on Dec 16: `id, accountId, date, postedDate, transactionDescription, debit, credit, runningBalance, transactionType, transactionTypeDescription, transactionLocation, recurringPayIndicator, isDisputable, showChequeImage, showRunningBalance, billableIndicator, units, unitPrice, paymentMethod, merchantCategoryId, merchantClass, customCategoryId, fitId, pendingIndicator, creditCardNumber, hasCleansedMerchantInfo, descriptionLine1, descriptionLine2, descriptionLine3, swpRedemptionStatus, swpRedemptionAmountPoints, swpRedemptionAmountDollars, serviceChargeBreakdown, transactionTags, interacInfo, offerDetails, merchantClassCode, countryCode, creditCardTransactionId`. **`creditCardNumber` must never leave the extension**: the extension sends only the fields in the table above.

**QFX file** (Quicken, OFX 1.02 SGML, CHARSET 1252): one `<STMTTRN>` per transaction with `TRNTYPE`, `DTPOSTED` (noon EST), `TRNAMT` (signed), `FITID`, `NAME`, `MEMO`, plus `LEDGERBAL` and `AVAILBAL`. `NAME` is often generic (`POS PURCHASE`); the merchant is the third `;`-field of `MEMO`.

### Which ID is stable

| Source and account | ID | Stable? |
| --- | --- | --- |
| JSON, chequing | `id` | Same on an immediate re-fetch; long-term stability untested |
| JSON, Visa | `id` | **No**: it is the row index (`"0"`, `"1"`, `"2"`) |
| JSON, Visa | `fitId` | Looks bank-issued and unique |
| QFX, chequing | `FITID` | Built as account + date + per-day sequence (`000070667993` `20261102` `00001`), so it can shift if a same-day transaction appears late |

**Decision:** `imported_id` = `simplii:<last 4 of account>:<fitId if present, else id>`. The importer stores these IDs and never derives one from a row's position.

## Architecture and tech stack

Two parts: a companion Chrome extension that runs in the owner's own Chrome and reads Simplii's JSON API after the owner signs in, and a Node.js importer service that plans each sync, transforms the transactions and imports them into Actual.

```mermaid
flowchart LR
    owner([Owner]) -- signs in, approves code --> simplii[Simplii web app<br/>in owner's Chrome]
    ext[Companion extension<br/>same Chrome profile] -- reads token, GET accounts / transactions --> simplii
    ext -- GET /sync-plan, POST /imports<br/>API key, LAN or Tailscale --> svc[Importer service<br/>Node.js + Fastify]
    svc -- importTransactions --> actual[(Actual server)]
    svc -- alerts, heartbeat --> ntfy[ntfy + healthchecks.io]
    ntfy -- push --> owner
```

The extension is the only part that touches Simplii, and only after the owner has signed in. It never sees the password, never stores the token, and sends the importer only the transaction fields it needs. The importer never talks to Simplii.

| Layer | Choice | Why |
| --- | --- | --- |
| Language | Node.js 22+ with TypeScript | `@actual-app/api` is a Node package |
| Simplii access | Chrome extension (Manifest V3), loaded unpacked in the owner's Chrome profile | Simplii refuses sign-in from any remote-controlled browser; an ordinary extension in a normal Chrome is accepted |
| Extension → importer | `fetch` from the extension's service worker to the Control API | Same API the owner uses for manual control |
| Actual | `@actual-app/api`, pinned to the server's version | Official client; dedup via `importTransactions` |
| State | SQLite (`better-sqlite3`) | Run history and status |
| Alerts | ntfy (Telegram optional) + healthchecks.io | Push to phone; dead-man's switch |
| Scheduling | `node-cron` in the container | Daily "time to sign in" reminder |
| Tests | Vitest with recorded sample JSON | Transform and dedup logic offline |

## Core logic

Each run follows the same steps, and any failure stops the run and sends an alert rather than importing partial data.

1. **Sign in.** The owner opens Simplii in the Chrome profile that has the extension and signs in, approving a code or push if asked. Nothing is automated here.
2. **Read the token.** The extension reads `JSON.parse(sessionStorage['ebanking:session_token'])` in the Simplii tab, keeps it in memory only, and never sends it to the importer.
3. **Get the plan.** The extension calls the importer's GET `/sync-plan`, which returns, for each mapped account, the date window to fetch (step 5).
4. **List accounts** with GET `/ebm-ai/api/v2/json/accounts` and match them to the plan by last 4 digits.
5. **Windows** (worked out by the importer): from = (latest imported date for that account in Actual) − 7 days of overlap, or the configured start date on the first run; to = today. Cap at 13 months back.
6. **Fetch transactions** from the JSON API, paging by 100 until `meta.hasNext` is false. Split the range by the run's `chunk` setting: `weekly` (7-day windows, the default) or `all` (whole range at once), so the two can be compared when transactions go missing.
7. **Send** each account's transactions to the importer with POST `/imports`, keeping only the fields in the Data formats table (never `creditCardNumber`), plus Simplii's account balance for the check in step 10.
8. **Transform** each posted transaction into an Actual transaction (see Data formats), with `cleared: true`.
9. **Import** with `@actual-app/api` `importTransactions(accountId, txns)`: it skips any `imported_id` already present and runs Actual's rules.
10. **Verify:** compare Simplii's balance with the Actual account balance. A mismatch triggers a warning alert with both figures.
11. **Record** the run (time, counts added/updated, status) and send a success heartbeat. The extension shows the result in a small panel on the Simplii page.

**Alerting.** Every alert goes to a push service (ntfy, self-hosted or ntfy.sh; Telegram as an alternative). Alerts fire on:

- a Simplii API error or unexpected response (likely a Simplii change);
- an import error or a balance mismatch;
- the daily reminder to sign in (phase 2);
- no successful run for 48 hours, sent by an external dead-man's switch (for example healthchecks.io) so it fires even if the importer is down.

**Schedule.** A run starts whenever the owner signs in to Simplii with the extension installed. In phase 2 the importer sends a daily push reminder; Simplii sessions time out quickly, so no long-lived session is kept.

## Configuration, security and deployment

The importer runs as one container beside the existing Actual container on the Linux server, with secrets in files that only it can read. The extension is loaded unpacked in a Chrome profile kept for banking.

**Configuration** (`config.yml` plus Docker secrets)

| Setting | Example | Where |
| --- | --- | --- |
| Actual server URL, password, sync ID, encryption password | `http://actual:5006` | Docker secrets / env |
| Control API key | — | Docker secret; also entered once in the extension's options |
| Account map | Simplii last 4 `7993` → Actual account "Chequing" | `config.yml` |
| First-run start date | `2026-01-01` | `config.yml` |
| Overlap days | `7` | `config.yml` |
| ntfy topic URL, healthcheck URL | — | env |
| Reminder schedule | `0 6 * * *` | env |
| Importer URL | `http://127.0.0.1:3000` (phase 1), LAN or Tailscale address (phase 2) | extension options |

The Simplii card number and password are no longer configuration: the owner types them into Simplii's own page.

### Security rules

- Bank credentials are typed only into Simplii's own page; the extension and importer never read or store them.
- The session token stays inside the extension, in memory, for the length of one run; it is never logged, stored or sent to the importer.
- The extension sends the importer only the transaction fields it needs; `creditCardNumber` and full account numbers never leave the browser (accounts are identified by last 4 digits).
- Logs mask card numbers and account numbers to their last 4 digits and never print tokens.
- The extension's host permissions are limited to `https://online.simplii.com/*` and the importer's address.
- Every Control API call needs the API key; no inbound port is exposed to the internet: the API listens on localhost, the LAN or Tailscale only.
- The tool only reads: no transfers, payments or setting changes are ever coded.
- No automation is ever added to the sign-in, and nothing disguises the extension or the browser from Simplii's security checks.
- Pin `@actual-app/api` to the server's Actual version, since a mismatch stops budgets from opening.

### Deployment

- Importer image based on the official Node.js image, Node 24+ (`@actual-app/api` 26.12.0 requires Node >= 22; the project supports only Node 24, since Node 22 reaches end-of-life in April 2027); no browser in the image.
- `docker-compose.yml` service `simplii-importer` on the same network as `actual`; a volume for `state/` (run history in SQLite).
- Extension: loaded with Developer mode → "Load unpacked" in `chrome://extensions` (Chrome 137+ no longer accepts `--load-extension`), in a Chrome profile kept for banking.
- Commands: `serve` (Control API, which the extension calls), `status`.

## Risks and open questions

The largest risks are Simplii changing its web app, and how often sign-in needs a code; automated sign-in is ruled out.

### Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Bot detection (Akamai, ThreatMetrix) | Sign-in refused (403) | **Happened Dec 16 to every remote-controlled browser.** Sign-in is always by hand in a normal Chrome; the extension only reads after sign-in |
| Code required on many sign-ins | Each run waits on the owner | The owner is signing in anyway; PUSH approval in the Simplii app keeps it quick; measure how often |
| Simplii changes its pages, token storage or API (for example the `api-precheck` headers) | Run fails | Alert on any unexpected response; endpoints, headers and the token key in one extension module |
| Chrome restricts unpacked extensions | Extension stops loading | Developer mode "Load unpacked" is Chrome's documented route; watch Chrome release notes |
| Chequing `id` changes over time | Duplicates in Actual | Test stability across days before relying on it; fall back to amount + date + description hash |
| Actual's fuzzy matching merges look-alike transactions (same day, amount, payee) | Missing transactions | A known Actual issue ([#2562](https://github.com/actualbudget/actual/issues/2562)); always send `imported_id`; check balances after import |
| Electronic access agreement | Liability for losses from credential use | Credentials are never shared with any tool or third party; read-only; owner accepts the remaining risk knowingly (not legal advice) |

### Open questions

- [ ] How often does Simplii ask for a code when signing in from the same Chrome profile? Test across several days.
- [ ] Is there a "remember this device" option on the code screen?
- [ ] Does the chequing `id` stay the same over days and weeks?
- [ ] What caused the original "more than a week misses transactions" problem? A 6-week range returned all 110 transactions in both QFX and JSON, so look-alike merging in Actual is the leading suspect.
- [ ] How does the JSON API show pending Visa transactions, and do they change ID when they post?
- [ ] How long does a session last idle, and does the GET `/sessions` refresh extend it?
- [ ] Does the JSON API answer a call made outside the browser (from Node, with the token)? Untested; the design does not depend on it.
- [x] ~~Can a script sign in?~~ No: Simplii refuses any remote-controlled browser (Recon update, Dec 16, 2026).

## Control API

A small HTTP API in the importer gives the extension and the owner control over every import, so problems can be spotted and re-runs done without touching code.

| Method and path | Does | Key inputs |
| --- | --- | --- |
| GET `/health` | Liveness and last run result | — |
| GET `/sync-plan` | For each mapped account: the date window to fetch, from the latest imported date in Actual | `accounts`, `mode`, `from`, `to`, `chunk` (as for `POST /imports`) |
| POST `/imports` | Imports the transactions the extension fetched for one or more accounts; returns a run id | see below |
| GET `/imports/{id}` | Run status, per-account counts (received, added, skipped as duplicates), errors; for a dry run, the transactions that would be added | — |
| GET `/imports` | Run history, newest first | `limit` |
| GET `/accounts` | Mapped accounts with Actual balance, latest imported date and the Simplii balance from the last run | — |

### `GET /sync-plan` query

| Field | Values | Default |
| --- | --- | --- |
| `accounts` | list of account keys (last 4 digits, e.g. `["7993"]`) or `"all"` | `"all"` |
| `mode` | `since_last`: from the latest transaction in Actual (minus the overlap) to today · `range`: from `from` to `to` | `since_last` |
| `from`, `to` | `YYYY-MM-DD`, only with `mode: range` | — |
| `chunk` | `weekly`: 7-day windows · `all`: the whole range at once (still paged by 100) | `weekly` |

### `POST /imports` body

| Field | Values | Default |
| --- | --- | --- |
| `accounts` | per account: last 4 digits, Simplii balance, and the transactions (fields from the Data formats table only) | — |
| `dryRun` | `true`: match against Actual, change nothing | `false` |

### Rules

- One run at a time: a second `POST /imports` while one runs returns 409.
- Every call needs an API key header; the API listens on localhost, the LAN or Tailscale only, and allows the extension's origin only.
- A body with fields outside the Data formats table (for example `creditCardNumber`) is rejected.
- Built with Fastify; request bodies validated with a schema.

## Phases and milestones

The project ships in four phases, and each ends with a working product. Phase 1 already replaces the manual routine; phase 2 makes it run itself apart from signing in; phases 3 and 4 add a web UI and other banks.

### Phase 1: Sign in, everything else automatic

**MVP:** sign in to Simplii in the banking Chrome profile, and every new transaction for the four accounts lands in Actual with no duplicates.

1. **Project setup.** Node 24+ and TypeScript repo, ESLint, `.env.example`, `config.yml` schema, Docker secrets layout, `.gitignore` for secrets. *(Done.)*
2. **Companion extension.** Manifest V3 extension for `online.simplii.com`: waits for sign-in, reads and parses the token, lists accounts, fetches paged transactions for a date window, keeps only the needed fields, shows progress in a small panel. Options page for the importer URL and API key.
3. **Transform and IDs.** Map JSON to Actual transactions (amount in cents, payee, notes, `imported_id`); unit tests built from the recon samples.
4. **Actual import.** `@actual-app/api` init, account map, `importTransactions`, balance check; first real import into a test budget copy.
5. **Sync windows and state.** Latest-date lookup, overlap, `weekly` and `all` chunking, 13-month cap, SQLite run history; prove that re-runs add zero duplicates.
6. **Control API.** Fastify server with `/sync-plan`, `/imports` and `/accounts`, API key, origin check, one-run lock and dry run; the extension calls it. Phase 1 is done when one sign-in catches all four accounts up.

### Phase 2: Daily sync with a reminder

**MVP:** the importer runs in Docker beside Actual, sends a push every morning asking the owner to sign in, and alerts on any failure. A fully unattended sign-in is not possible without disguising automation from Simplii's security, so it is not planned.

1. **Alerts and health.** ntfy alerts for every failure type, the daily sign-in reminder, a heartbeat to a dead-man's switch, and a `status` command.
2. **Containerize and schedule.** Dockerfile on the Node.js image, compose service beside Actual, extension pointed at the server over the LAN or Tailscale; run it for one week and compare against the bank.

### Phase 3: Web UI

**MVP:** a LAN-only page showing recent runs, per-account status and balances, and a Run again button. Milestones are planned when phase 2 ships.

### Phase 4: Other banks

**MVP:** one more bank behind a common provider interface (list accounts, fetch transactions), so Simplii becomes one provider of several. Which bank comes next, and whether its site allows the same extension approach, is open.
