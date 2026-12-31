# Simplii to Actual Budget auto-importer: project spec

Dec 13, 2026 · updated Dec 17, 2026 · @Kwasi ASante

## Overview

A self-hosted importer that pulls new Simplii Financial transactions for each account into a self-hosted Actual Budget, and alerts the owner the moment anything fails. Once a day, the importer asks the owner by phone push whether to sync; on Proceed it opens a browser in a container on the owner's server, and the owner signs in to Simplii through a remote view of that browser. A small companion extension in the browser then reads the transactions from Simplii's JSON API and hands them to the importer service, which imports them into Actual. It replaces a 12-step manual routine (download QFX week by week, import by hand) and SimpleFIN, which costs $15/year and fails silently when its bank connection expires.

### Goals

- Import every new posted transaction for the chequing, savings, TFSA and Visa accounts with one manual step: signing in to Simplii. The $0 line of credit and the dormant USD savings are skipped in v1.
- Never create duplicates, even when date windows overlap or a run is repeated.
- Catch up automatically after downtime (up to the 13 months Simplii keeps).
- Once a day by default, at a time the owner chooses, ask the owner to sign in; the owner can skip a day, and the next round catches up.
- Alert by phone push on any failure, and when it is time to sign in.
- Run entirely on the server beside Actual: no PC has to be on.
- Bank credentials are typed only into Simplii's own page: the importer never sees the card number or password.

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
| Refresh session | GET `/ebm-anp/api/v1/json/sessions` | Keeps the session alive (confirmed Dec 18, 2026; see Session idle test). Returns `{entitlements, clientFeatures, segment, lastSignOn}`, no timeout field. Sign-out is DELETE on the same path. |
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

### Server test, Dec 17, 2026: a browser in a container is accepted

The same extension was loaded into Chromium running in a Docker container, with no remote-debugging switch, on a virtual screen (Xvfb) that the owner viewed in a web page (noVNC) and used to sign in by hand. Test kit: `spikes/server-browser/` (PR #65).

| Where | POST `/sessions` | Accounts | Transactions (30 days) |
| --- | --- | --- | --- |
| Dev PC, Docker Desktop | **401**, code page, signed in | 200, 7 accounts | 200, 82 |
| Owner's server (Ubuntu 22.04, Docker 29.10), viewed over an SSH tunnel | **401**, code page, signed in | 200, 7 accounts | 200, 85 |

So the whole tool can run on the server beside Actual. What makes Simplii refuse a browser is the remote-control switch, not Linux, a container or a virtual screen. Not yet tested: repeated rounds over several days, and remote access other than an SSH tunnel.

Note for the owner's network: a DNS blocker was refusing `w-profiling.simplii.com`. Sign-in still worked, but blocking the bank's own fraud check can make sign-ins look riskier; allow that host.

### Session idle test, Dec 18, 2026: about 10 minutes, and GET /sessions extends it

A dev-only timer in the extension (#17) waited a set time with no calls to Simplii and no touching of the page, then made one call (GET accounts) to see whether the session was still alive. Chrome on the dev PC, a fresh sign-in for each run.

| Wait | Calls during the wait | Result |
| --- | --- | --- |
| 9 min | none | alive |
| 11 min | none | ended |
| 14 min | none | ended |
| 20 min | none | ended |
| 20 min | GET `/sessions` every 3 min | alive |

- **Idle lifetime: between 9 and 11 minutes**, most likely 10, not the 15 minutes on Simplii's [legal page](https://www.simplii.com/en/legal.html).
- **An ended session answers 403 `api-precheck-fail`**, not 401: the same code as a bad token. A 403 can mean either.
- **GET `/sessions` keeps the session alive.** The page's own timer doesn't see it, so the page still shows its dialog at about 10 minutes.
- **The page has its own timer** and makes no call to Simplii while idle. At about 8 minutes it shows "Need more time? … this page will expire in less than 2 minutes", and at about 10 minutes "You've been gone for a while". It stays on the accounts app until the owner clicks OK, then shows "Your session has timed out" (Result #0003).
- Not tested: what the sign-out DELETE returns on an ended session.

For the design: a round takes seconds after sign-in, so 10 minutes is enough. The importer must not hold a signed-in session waiting on the owner for more than a few minutes. If a round ever has to wait, the extension can call GET `/sessions` every few minutes.

## Data formats and transaction IDs

The JSON transactions API is the only data source: it returned exactly the same 110 chequing transactions for Nov 1–Dec 13, 2026 as the QFX file, with no file to download. The QFX format is kept below for cross-checks only.

**JSON transaction record** (fields the importer uses)

| Field | Example | Use in Actual |
| --- | --- | --- |
| `id` | `"693331237"`, `"-830392344"` | None: it changes between sessions (#31), so `imported_id` never reads it |
| `fitId` | `"202633406877590"` (Visa); `null` (chequing) | `imported_id` for the Visa |
| `date`, `postedDate` | `2026-12-03T00:00:00-05:00` | `date` = `postedDate` (Visa `date` can be a day earlier); the posted day is part of the content id |
| `debit`, `credit` | `30.75`, `null` | `amount` = credit − debit, in cents; part of the content id |
| `descriptionLine1/2/3` | `POS PURCHASE`, `TIM HORTONS 7625` | `payee_name` from line 2 when line 1 is a generic type, else line 1 (see below); part of the content id |
| `transactionDescription` | full text | `notes`; part of the content id |
| `transactionType` | `POS`, `XFR`, `PAY` | rules and transfer detection |
| `pendingIndicator` | `false` | skip `true` (v1, #29), counted in the run report. It is imported in a later round once posted, as long as it posts within the 7-day overlap; #32 checks that |
| `runningBalance` | `9768.72` | balance check after import |

**Payee (#27).** Line 1 is either the payee or a generic type with the payee on line 2. The generic types, found on the owner's chequing account for Oct 2 to Dec 31, 2026 (each repeats across rows with different line 2s), are `POS PURCHASE`, `POS REFUND`, `INTERAC E-TRANSFER RECEIVE` and `INTERAC E-TRANSFER SEND` (`GENERIC_LINE1` in `src/transform/payee.ts`). Cheques, deposits, bill payments, interest and service charges have only line 1; other transfers have line 1 and sometimes line 2. On the Visa, line 1 is the merchant and line 2 other text, so line 1 is the payee. A blank line comes as `" "` on deposit accounts and `""` on the Visa; every text is trimmed. If line 1 is generic but line 2 is blank, line 1 is the payee.

**Pending Visa transactions (#32, Dec 31, 2026).** Simplii's own page asks for the Visa's transactions with `ccTransactionState=both`; the importer's call leaves that setting out, and then Simplii returns posted rows only (a check over the same days found no pending row while the page showed two). With it, a pending row has `pendingIndicator: true`, `postedDate: null`, `fitId: null`, and a `date` with the time of day (`2026-12-30T18:15:46-05:00`) instead of midnight; the shared schema accepts it. Posted Visa rows show `date` up to 5 days before `postedDate` (Dec 24 → Dec 29, over the holidays). Two payments on the same day for the same amount had different `fitId`s. Still to see: what the purchase looks like once posted (its `fitId`, `date` and `postedDate`).

The full field list seen on Dec 16: `id, accountId, date, postedDate, transactionDescription, debit, credit, runningBalance, transactionType, transactionTypeDescription, transactionLocation, recurringPayIndicator, isDisputable, showChequeImage, showRunningBalance, billableIndicator, units, unitPrice, paymentMethod, merchantCategoryId, merchantClass, customCategoryId, fitId, pendingIndicator, creditCardNumber, hasCleansedMerchantInfo, descriptionLine1, descriptionLine2, descriptionLine3, swpRedemptionStatus, swpRedemptionAmountPoints, swpRedemptionAmountDollars, serviceChargeBreakdown, transactionTags, interacInfo, offerDetails, merchantClassCode, countryCode, creditCardTransactionId`. **`creditCardNumber` must never leave the extension**: the extension sends only the fields in the table above.

**QFX file** (Quicken, OFX 1.02 SGML, CHARSET 1252): one `<STMTTRN>` per transaction with `TRNTYPE`, `DTPOSTED` (noon EST), `TRNAMT` (signed), `FITID`, `NAME`, `MEMO`, plus `LEDGERBAL` and `AVAILBAL`. `NAME` is often generic (`POS PURCHASE`); the merchant is the third `;`-field of `MEMO`.

### Which ID is stable

| Source and account | ID | Stable? |
| --- | --- | --- |
| JSON, chequing, savings, line of credit | `id` | **No**: the same on an immediate re-fetch, but every one changed from one day's session to the next (Id check below) |
| JSON, Visa | `id` | **No**: it is the row index (`"0"`, `"1"`, `"2"`) |
| JSON, Visa | `fitId` | Looks bank-issued and unique; all 15 the same from one day to the next (Id check below); null while pending (#32) |
| QFX, chequing | `FITID` | Built as account + date + per-day sequence (`000070667993` `20261102` `00001`), so it can shift if a same-day transaction appears late |

**Id check, Dec 29 to 30, 2026 (#31).** A dev-only button saved, for every downloadable account, each row's `fitId ?? id` and a hash of its content (date, amounts, running balance, descriptions) for a fixed closed range (Nov 22 to Dec 22). The next day, in a new session, it fetched the same range and matched rows by that hash.

| Account | Rows | Same id | Changed id |
| --- | --- | --- | --- |
| Chequing (by `id`) | 93 | 0 | 93 |
| Savings (by `id`) | 2 | 0 | 2 |
| Registered savings (by `id`) | 1 | 0 | 1 |
| Line of credit (by `id`) | 5 | 0 | 5 |
| Visa (by `fitId`) | 15 | 15 | 0 |

Every row's content matched (0 missing, 0 new), so the transactions were the same and only the deposit and line-of-credit ids moved. Those ids look like signed 32-bit numbers (`-830392344`). Whether they change with each session or each day wasn't tested; either way they can't be used.

**Decision (updated Dec 30, 2026):** when Simplii sends a `fitId` (the Visa), `imported_id` = `simplii:<last 4 of account>:<fitId>`. Accounts without one (chequing, savings, line of credit) can't use `id`; their `imported_id` is built from the transaction's content (#101):

```text
imported_id = simplii:<last 4 of account>:<hash>#<n>
hash        = first 16 hex characters of SHA-256 of
              JSON.stringify([posted day, amount in cents, transactionDescription,
                              descriptionLine1, descriptionLine2, descriptionLine3])
```

- **Posted day:** the `YYYY-MM-DD` part of `postedDate` as Simplii sends it, which is the bank's own day; it is never converted to another time zone. A row without a `postedDate` (pending) has no content id; pending rows are skipped first (#29).
- **Amount:** credit − debit in whole cents, a missing side counted as 0.
- **Descriptions:** trimmed; null and empty are the same.
- **`n`:** 0, 1, 2… across rows with the same hash (so the same day), in the order Simplii returns them. Identical rows are interchangeable, so which one gets `#0` doesn't matter. When a twin first shows up in a later fetch, the first row keeps `#0` and the new one gets `#1`.
- **Left out:** the running balance (a late transaction with an earlier date shifts the running balance of every row after it, which would change their ids and import them again), the row `id`, and the row's position in a page.
- **Whole days only:** the ids are numbered over one account's whole fetch, never one window at a time. The windows in step 5 and the weekly split in step 6 start and end on whole days, and for these accounts `date` equals `postedDate` in every sample (Dec 2026), so whichever of the two Simplii's range filter reads, a fetch holds every row of each day in it.
- **Known edge:** if one of two identical same-day transactions is reversed and disappears from Simplii, the other one's number can shift from `#1` to `#0`, or the reverse. This is rare, and Actual's own duplicate matching is a second check.

**Building the id (#28):** for each row of one account's fetch, `fitId` when it has one, else the content id. A credit card (`subCategory` `CREDIT_CARD`) must have a `fitId` on every row: one without stops that account's import rather than fall back to a content id, which would import the card's history again. The content ids are numbered over the rows without a `fitId`. If two rows get the same id, the account's import stops.

Code: `src/transform/content-id.ts` and `src/transform/imported-id.ts`. The importer never derives an id from a row's position.

## Architecture and tech stack

Three parts, all on the owner's server: a **browser container** (Chromium on a virtual screen, viewed remotely through noVNC), a **companion extension** in that browser that reads Simplii's JSON API after the owner signs in, and a Node.js **importer service** that runs each sync round, transforms the transactions and imports them into Actual.

```mermaid
flowchart LR
    owner([Owner]) -- views and signs in<br/>noVNC, remote access --> chromium
    subgraph browser [Browser container]
        chromium[Chromium<br/>Simplii web app] --- ext[Companion extension]
    end
    chromium -- sign-in, code --> simplii[(Simplii)]
    ext -- reads token, GET accounts / transactions --> simplii
    ext -- GET /sync-plan, POST /imports<br/>API key, internal network --> svc[Importer service<br/>Node.js + Fastify]
    svc -- open / close the browser --> launcher[Launcher<br/>in browser container]
    svc -- importTransactions --> actual[(Actual server)]
    svc -- prompts, results, alerts, heartbeat --> ntfy[ntfy + healthchecks.io]
    ntfy -- push: Proceed / Snooze --> owner
```

The extension is the only part that touches Simplii, and only after the owner has signed in. The browser runs only during a sync round; the importer starts and stops it through a small launcher inside the browser container, so neither container needs access to Docker itself. It never sees the password, never stores the token, and sends the importer only the transaction fields it needs. The importer never talks to Simplii.

| Layer | Choice | Why |
| --- | --- | --- |
| Language | Node.js 22+ with TypeScript | `@actual-app/api` is a Node package |
| Simplii access | Chrome extension (Manifest V3) | Simplii refuses sign-in from any remote-controlled browser; an ordinary extension in a normal browser is accepted |
| Browser | Debian's Chromium in its own container, loaded with `--load-extension`; Xvfb, fluxbox, x11vnc and noVNC | Proven on the server Dec 17; branded Chrome 137+ ignores `--load-extension`, Chromium still honours it |
| Remote view | noVNC in a web page, reached through the chosen remote access (see Deployment) | Works from a phone or any PC; nothing to install |
| Extension → importer | `fetch` from the extension's service worker to the Control API, over the containers' internal network | Same API the owner uses for manual control |
| Actual | `@actual-app/api`, pinned to the server's version | Official client; dedup via `importTransactions` |
| State | SQLite (`better-sqlite3`) | Run history and status |
| Alerts | ntfy (Telegram optional) + healthchecks.io | Push to phone; dead-man's switch |
| Scheduling | `node-cron` in the importer | Starts the daily sync round (phase 2) |
| Tests | Vitest with recorded sample JSON | Transform and dedup logic offline |

## Core logic

Each run follows the same steps, and any failure stops the run and sends an alert rather than importing partial data.

1. **Sign in.** During a sync round (below), the browser opens at Simplii's sign-on page. The owner opens the browser view and signs in, approving a code or push if asked. Nothing is automated here.
2. **Read the token.** The extension reads `JSON.parse(sessionStorage['ebanking:session_token'])` in the Simplii tab, keeps it in memory only, and never sends it to the importer.
3. **Get the plan.** The extension calls the importer's GET `/sync-plan`, which returns, for each mapped account, the date window to fetch (step 5).
4. **List accounts** with GET `/ebm-ai/api/v2/json/accounts` and match them to the plan by last 4 digits.
5. **Windows** (worked out by the importer): from = (latest imported date for that account in Actual) − 7 days of overlap, or the configured start date on the first run; to = today. Cap at 13 months back.
6. **Fetch transactions** from the JSON API, paging by 100 until `meta.hasNext` is false. Split the range by the run's `chunk` setting: `weekly` (7-day windows, the default) or `all` (whole range at once), so the two can be compared when transactions go missing.
7. **Send** each account's transactions to the importer with POST `/imports`, keeping only the fields in the Data formats table (never `creditCardNumber`), plus Simplii's account balance for the check in step 10 and its account type (`subCategory`), which tells the importer which account is a credit card.
8. **Transform** each posted transaction into an Actual transaction (see Data formats), with `cleared: true`. The date is the `YYYY-MM-DD` part of `postedDate` as Simplii sends it, never converted to another time zone; the amount is credit − debit, each side rounded to whole cents (`src/transform/transaction.ts`).
9. **Import** with `@actual-app/api` `importTransactions(accountId, txns)`: it skips any `imported_id` already present and runs Actual's rules.
10. **Verify:** compare Simplii's balance with the Actual account balance. A mismatch triggers a warning alert with both figures.
11. **Record** the run (time, counts added/updated, status) and send a success heartbeat. The extension shows the result in a small panel on the Simplii page.
12. **Close.** The extension ends the Simplii session (DELETE `/ebm-anp/api/v1/json/sessions`, as the page's own Sign out does), the importer closes the browser and pushes the result.

**Alerting.** Every alert goes to a push service (ntfy, self-hosted or ntfy.sh; Telegram as an alternative). Alerts fire on:

- a Simplii API error or unexpected response (likely a Simplii change);
- an import error or a balance mismatch;
- the sync round's prompts and reminders (phase 2);
- no successful run for 48 hours, sent by an external dead-man's switch (for example healthchecks.io) so it fires even if the importer is down.

### Sync rounds

A **sync round** is one attempt to sign in and import. Only one round runs at a time. In phase 1 the owner starts a round by hand (`sync` command or POST `/rounds`); in phase 2 the importer also starts one on a schedule, every 24 hours by default at a time the owner chooses. Simplii sessions time out after about 10 minutes of inactivity (Session idle test), so no long-lived session is kept: every round is a fresh sign-in.

```mermaid
stateDiagram-v2
    [*] --> Asked: scheduled time (phase 2)
    [*] --> Waiting: started by hand
    Asked --> Waiting: Proceed
    Asked --> Skipped: Snooze, or no answer in 30 min
    Waiting --> Waiting: 15 min, reminder push
    Waiting --> Importing: owner signed in
    Waiting --> Skipped: 30 min, not signed in
    Importing --> Done
    Importing --> Failed
    Done --> [*]
    Skipped --> [*]
    Failed --> [*]
```

| State | What happens | Push to the owner |
| --- | --- | --- |
| Asked (phase 2) | Prompt sent; browser still closed | "Time to sync Simplii", with Proceed and Snooze buttons |
| Waiting | Browser open at the sign-on page; the extension watches for sign-in | Link to the browser view; one reminder after 15 min |
| Importing | Extension fetches and sends the data; importer imports it | "Signed in, importing" |
| Done | Session ended, browser closed, run recorded | Counts per account; balance warnings if any |
| Skipped | Browser closed if open; nothing imported | "Skipped: next round at …" |
| Failed | Session ended if possible, browser closed, run recorded | The error, as an alert |

A skipped day loses nothing: the next round's window starts from the latest imported date minus the overlap. The 15- and 30-minute times are settings.

## Configuration, security and deployment

The importer and the browser run as two containers beside the existing Actual container on the owner's Linux server, with secrets in files that only the importer can read. The extension is built into the browser container.

**Configuration** (`config.yml` plus Docker secrets)

| Setting | Example | Where |
| --- | --- | --- |
| Actual server URL, password, sync ID, encryption password | `http://actual:5006` | Docker secrets / env |
| Control API key | — | Docker secret; also entered once in the extension's options |
| Account map | Simplii last 4 `7993` → Actual account "Chequing" | `config.yml` |
| First-run start date | `2026-01-01` | `config.yml` |
| Overlap days | `7` | `config.yml` |
| ntfy topic URL, healthcheck URL | — | env |
| Sync time | `06:00` daily (every 24 hours); phase 2 | `config.yml` |
| Sign-in reminder, round timeout | `15` and `30` minutes | `config.yml` |
| Browser view URL sent in pushes | depends on the remote access chosen | `config.yml` |
| Importer URL | `http://simplii-importer:3000` (internal network) | browser image; extension options to change |

The Simplii card number and password are no longer configuration: the owner types them into Simplii's own page.

### Security rules

- Bank credentials are typed only into Simplii's own page; the extension and importer never read or store them.
- The session token stays inside the extension, in memory, for the length of one run; it is never logged, stored or sent to the importer.
- The extension sends the importer only the transaction fields it needs; `creditCardNumber` and full account numbers never leave the browser (accounts are identified by last 4 digits).
- Logs mask card numbers and account numbers to their last 4 digits and never print tokens.
- The extension's host permissions are limited to `https://online.simplii.com/*` and the importer's address.
- Every Control API call needs the API key. The extension reaches the API over the containers' internal network.
- The browser view (noVNC) is never reachable without the chosen remote access (SSH tunnel, Tailscale, or HTTPS with its own login); it runs only during a sync round. VNC itself listens only inside the browser container.
- The browser container runs as a non-root user with Chromium's sandbox on, under a seccomp profile that allows only what the sandbox needs (`unconfined` was a test-only shortcut). Neither container gets the Docker socket.
- The browser profile volume holds Simplii's cookies (keeping it makes the browser a known device). Only the browser container mounts it.
- The tool only reads: no transfers, payments or setting changes are ever coded.
- No automation is ever added to the sign-in, and nothing disguises the extension or the browser from Simplii's security checks.
- Pin `@actual-app/api` to the server's Actual version, since a mismatch stops budgets from opening.

### Deployment

- Importer image based on the official Node.js image, Node 24+ (`@actual-app/api` 26.12.0 requires Node >= 22; the project supports only Node 24, since Node 22 reaches end-of-life in April 2027); no browser in the image.
- Browser image on Debian with Chromium, the Chromium sandbox, Xvfb, fluxbox, x11vnc and noVNC, the extension, and a small launcher that opens and closes Chromium when the importer asks; `shm_size: 1gb`. Starting point: `spikes/server-browser/`.
- `docker-compose.yml` with services `simplii-importer` (on the same network as `actual`, a volume for `state/`) and `simplii-browser` (a volume for the browser profile); only the noVNC port is published, and only as the remote access needs.
- Commands: `serve` (Control API and scheduler), `sync` (start a round now), `status`.
- Fallback: the same extension also works loaded unpacked in a normal Chrome on any PC (proven Dec 16), if the container route ever stops working.

**Remote access** to the browser view, still to be chosen (phase 2 milestone):

| Option | Reaches it from | Exposed to the internet | Note |
| --- | --- | --- | --- |
| SSH tunnel to `127.0.0.1:6080` | a PC with SSH | nothing | Tested Dec 17; the phase 1 default |
| Tailscale | any device with Tailscale | nothing | Needs the app on each device |
| DuckDNS name, HTTPS reverse proxy and its own login | any browser, including the phone | one HTTPS port | How the owner's other APIs are reached; the port can be open only during a round |

ntfy's Proceed and Snooze buttons call the Control API from the phone, so they need the same access path (or a link that opens a small page instead).

## Risks and open questions

The largest risks are Simplii changing its web app, and how often sign-in needs a code; automated sign-in is ruled out.

### Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Bot detection (Akamai, ThreatMetrix) | Sign-in refused (403) | **Happened Dec 16 to every remote-controlled browser.** Sign-in is always by hand in a normal browser with no remote-control switch; accepted in the server's container Dec 17; fallback to Chrome on a PC |
| Browser view exposed to the internet | Someone else reaches a signed-in bank session | Remote access needs its own login and TLS, runs only during a round; VNC never leaves the container |
| Owner misses the round | No import that day | Skipped rounds lose nothing; the next round catches up; the dead-man's switch alerts after 48 hours |
| Code required on many sign-ins | Each run waits on the owner | Measured (#16): no code on 6 sign-ins over 7 days with the container's saved profile. If one is asked, PUSH approval in the Simplii app keeps it quick |
| Simplii changes its pages, token storage or API (for example the `api-precheck` headers) | Run fails | Alert on any unexpected response; endpoints, headers and the token key in one extension module |
| Chrome restricts unpacked extensions | Extension stops loading | Developer mode "Load unpacked" is Chrome's documented route; watch Chrome release notes |
| Deposit account `id`s change between sessions | Duplicates in Actual | **Happened** (#31): those accounts' `imported_id` is built from the transaction's content (#101); the Visa keeps its `fitId` |
| Actual's fuzzy matching merges look-alike transactions (same day, amount, payee) | Missing transactions | A known Actual issue ([#2562](https://github.com/actualbudget/actual/issues/2562)); always send `imported_id`; check balances after import |
| Electronic access agreement | Liability for losses from credential use | Credentials are never shared with any tool or third party; read-only; owner accepts the remaining risk knowingly (not legal advice) |

### Open questions

- [x] ~~How often does Simplii ask for a code when signing in from the same Chrome profile?~~ Not once in 6 sign-ins from the server's container with its saved profile, Dec 22 to 29, 2026 (#16). Each went straight to the accounts page.
- [ ] Is there a "remember this device" option on the code screen? Still unknown: no code screen appeared in #16. Check the next time a code is asked.
- [x] ~~Does the chequing `id` stay the same over days and weeks?~~ No: all 93 chequing ids (and the savings and line-of-credit ids) changed from one day's session to the next; the Visa's `fitId`s didn't (Id check, Dec 29 to 30, 2026).
- [ ] What caused the original "more than a week misses transactions" problem? A 6-week range returned all 110 transactions in both QFX and JSON, so look-alike merging in Actual is the leading suspect.
- [ ] How does the JSON API show pending Visa transactions, and do they change ID when they post?
- [ ] What does the sign-out DELETE return once a session has timed out (401, or 403 like other calls)?
- [x] ~~How long does a session last idle, and does the GET `/sessions` refresh extend it?~~ About 10 minutes (alive at 9, ended at 11); yes, GET `/sessions` every 3 minutes kept one alive for 20 (Session idle test, Dec 18, 2026).
- [ ] Does the JSON API answer a call made outside the browser (from Node, with the token)? Untested; the design does not depend on it.
- [ ] Which remote access for the browser view: Tailscale, or DuckDNS with HTTPS and a login?
- [ ] Which seccomp profile lets Chromium's sandbox start without `unconfined`?
- [x] ~~Does the container's browser profile keep being accepted, and stop asking for codes, over several days?~~ Yes, over 7 days (#16). Keep the `browser-profile` volume: `docker compose down -v` deletes it, and a new profile will likely be asked for a code again.
- [x] ~~Can the browser run on the server?~~ Yes: Chromium in a container, viewed through noVNC (Server test, Dec 17, 2026).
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
| POST `/rounds` | Start a sync round now: the browser opens at the sign-on page | — |
| GET `/rounds/current` | State of the open round, time left, link to the browser view | — |
| POST `/rounds/{id}/proceed` | Answer an Asked round: open the browser | — |
| POST `/rounds/{id}/snooze` | Skip this round | — |
| POST `/rounds/{id}/cancel` | End the round now and close the browser | — |
| GET `/rounds` | Round history, newest first, with each round's import run | `limit` |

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
| `accounts` | per account: last 4 digits, Simplii's account type (`subCategory`: `CHEQUING`, `SAVINGS`, `CREDIT_CARD`…), Simplii balance, and the transactions (fields from the Data formats table only) | — |
| `dryRun` | `true`: match against Actual, change nothing | `false` |

### Rules

- One round at a time: a second `POST /rounds` while one is open returns 409. A `POST /imports` belongs to the open round; one with no open round, or while an import runs, returns 409.
- Every call needs an API key header; the API is reached over the internal network or the chosen remote access, never published openly, and allows the extension's origin only.
- A body with fields outside the Data formats table (for example `creditCardNumber`) is rejected.
- Built with Fastify; request bodies validated with a schema.

## Phases and milestones

The project ships in four phases, and each ends with a working product. Phase 1 already replaces the manual routine; phase 2 makes it run itself apart from signing in; phases 3 and 4 add a web UI and other banks.

### Phase 1: Sign in, everything else automatic

**MVP:** on the server, the owner starts a sync round, opens the browser view (SSH tunnel or LAN), signs in, and every new transaction for the four accounts lands in Actual with no duplicates; then the browser closes.

1. **Project setup.** Node 24+ and TypeScript repo, ESLint, `.env.example`, `config.yml` schema, Docker secrets layout, `.gitignore` for secrets. *(Done.)*
2. **Companion extension.** Manifest V3 extension for `online.simplii.com`: waits for sign-in, reads and parses the token, lists accounts, fetches paged transactions for a date window, keeps only the needed fields, shows progress in a small panel, ends the Simplii session when done. Options page for the importer URL and API key.
3. **Browser container.** Image built from the spike: Chromium with the extension, virtual screen, noVNC; non-root, sandbox on with a narrow seccomp profile; a launcher the importer calls to open and close Chromium; compose file with both services.
4. **Transform and IDs.** Map JSON to Actual transactions (amount in cents, payee, notes, `imported_id`); unit tests built from the recon samples.
5. **Actual import.** `@actual-app/api` init, account map, `importTransactions`, balance check; first real import into a test budget copy.
6. **Sync windows and state.** Latest-date lookup, overlap, `weekly` and `all` chunking, 13-month cap, SQLite run history; prove that re-runs add zero duplicates.
7. **Control API and sync rounds.** Fastify server with `/sync-plan`, `/imports`, `/accounts` and `/rounds`, API key, origin check, one-round lock and dry run; rounds started by hand, with the Waiting, Importing, Done, Skipped and Failed states and the 30-minute timeout. Phase 1 is done when one round catches all four accounts up.

### Phase 2: Daily sync round

**MVP:** once a day at the owner's chosen time, a push asks to sync; Proceed opens the browser, the owner signs in from their phone or any PC, and the result arrives as a push. Snooze or no sign-in within 30 minutes skips the day. A fully unattended sign-in is not possible without disguising automation from Simplii's security, so it is not planned.

1. **Alerts and health.** ntfy alerts for every failure type, a heartbeat to a dead-man's switch, and the `status` command.
2. **Schedule and prompts.** Daily round at the configured time (every 24 hours by default), the Asked state with Proceed and Snooze buttons, the 15-minute reminder, the 30-minute skip, and result pushes.
3. **Remote access.** Choose and set up Tailscale or DuckDNS with HTTPS and a login, open only during a round; then run for one week and compare against the bank.

### Phase 3: Web UI

**MVP:** a LAN-only page showing recent runs, per-account status and balances, and a Run again button. Milestones are planned when phase 2 ships.

### Phase 4: Other banks

**MVP:** one more bank behind a common provider interface (list accounts, fetch transactions), so Simplii becomes one provider of several. Which bank comes next, and whether its site allows the same extension approach, is open.
