# Simplii to Actual Budget auto-importer: project spec

Dec 13, 2026 · @Kwasi ASante

## Overview

A self-hosted Docker service that signs in to Simplii Financial on a schedule, pulls new transactions for each account, imports them into a self-hosted Actual Budget, and alerts the owner the moment anything fails. It replaces a 12-step manual routine (download QFX week by week, import by hand) and SimpleFIN, which costs $15/year and fails silently when its bank connection expires.

### Goals

- Import every new posted transaction for the chequing, savings, TFSA and Visa accounts without manual steps. The $0 line of credit and the dormant USD savings are skipped in v1.
- Never create duplicates, even when date windows overlap or a run is repeated.
- Catch up automatically after downtime (up to the 13 months Simplii keeps).
- Alert by phone push on any failure, and when a verification code (OTVC) is needed.
- Keep bank credentials only on the owner's own server.

### Out of scope for phase 1

- Other banks and a web UI: planned after phase 1 (see Phases). Multi-user support: not planned.
- Pending (unposted) transactions.
- Writing anything to Simplii: the tool is read-only.

**How it will be built:** in Learning Mode unless said otherwise. The owner writes the code; Claude guides one step at a time (Phases and milestones, below).

## Recon findings: Simplii web API

Simplii's online banking is a single-page app over a JSON API on `https://online.simplii.com`, the same platform CIBC uses. Recon on Dec 13, 2026 found that, once signed in, accounts and transactions can be read from that API directly; only sign-in and the QFX file download need a real browser.

**Common headers** for authenticated JSON calls:

| Header | Value |
| --- | --- |
| `X-Auth-Token` | session token from the sign-in response header `x-auth-token` (the web app keeps it in `sessionStorage['ebanking:session_token']`) |
| `Accept` / `Content-Type` | `application/vnd.api+json` |
| `brand` | `pcf` |
| `Client-Type` | `default_web` |
| `Accept-Language` | `en` |

### Endpoints observed

| Step | Method and path | Notes |
| --- | --- | --- |
| Sign in | POST `/ebm-anp/api/v1/json/sessions` | Body `{card, password, profilingId}`, header `WWW-Authenticate: CardAndPassword`. Returned **401** with a token when a code was required. |
| Choose code channel | POST `/ebm-anp/api/v2/json/otvcchannel` | `{transactionId, deliveryChannel}` (SMS, email, etc.). |
| Submit code | POST `/ebm-anp/api/v1/json/validateOtvc` | `{transactionId, channelType, otvc}`. |
| Refresh session | GET `/ebm-anp/api/v1/json/sessions` | Keeps the session alive; sign-out is DELETE on the same path. |
| List accounts | GET `/ebm-ai/api/v2/json/accounts` | Each account: hashed `id`, `number`, `categorization`, `balance`, `status`, `capabilities`. |
| List transactions | GET `/ebm-ai/api/v1/json/transactions?accountId=&filterBy=range&fromDate=YYYY-MM-DD&toDate=YYYY-MM-DD&limit=100&offset=0&sortAsc=true&sortByField=date` | Pages of 100; `meta.hasNext` says whether more remain. **Works from a script.** |
| Request QFX/CSV | POST `/ebm-ai/api/v1/json/downloadTransactions` | `{downloadTransaction:{accountId, criteria:"DATE_RANGE", format:"QUICKEN" or "CSV", fromDate, toDate}}` → 201 with `fileUri`. |
| Fetch file | POST `/ebm-ai/api/v1/json/downloadTransactions/file/{fileUri}?eb-target-site={token prefix}` | Form field `X-Auth-Token`. Returned **500 (code 0001)** to every script attempt; **200** only to the page's own hidden-form submit. |

### Accounts and download support

| Account | Category | Can download | Note |
| --- | --- | --- | --- |
| No Fee Chequing | DEPOSIT / CHEQUING | Yes | Main spending account |
| High Interest Savings | DEPOSIT / SAVINGS | Yes | |
| Tax-Free Savings (TFSA) | REGISTERED / SAVINGS | Yes | |
| Cash Back Visa | CREDIT / CREDIT\_CARD | Yes | |
| Personal Line of Credit | CREDIT / PLC | Yes | $0 balance |
| USD Savings | DEPOSIT / SAVINGS | Yes | Dormant: balance unavailable |
| RRSP Savings | REGISTERED / SAVINGS | **No** | Lacks the `DOWNLOAD_TRANSACTIONS` capability |

### Other facts

- A one-time verification code was required at this sign-in, from a browser profile Simplii had not seen before.
- Sign-in sends a `profilingId`, and the app loads a script from an obfuscated path: signs of device fingerprinting or bot detection.
- Simplii keeps up to 13 months of history.
- The download page also offers "All since last download" (`LAST_DOWNLOAD`), which relies on state kept by Simplii; the tool should not depend on it.

## Data formats and transaction IDs

The JSON transactions API is the primary data source: it returned exactly the same 110 chequing transactions for Nov 1–Dec 13, 2026 as the QFX file, in one script call with no file to download. QFX stays as a fallback and for cross-checks.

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

One Node.js container uses a real browser only to sign in, then talks to Simplii's JSON API and Actual's official client directly.

&#91;embedded content: importer architecture · 5 modules, 4 external systems\]

The session manager (highlighted) is the only part that touches Simplii's sign-in page; everything after it is plain HTTP and JSON. Code requests travel to the phone through ntfy, and the reply comes back to the session manager.

| Layer | Choice | Why |
| --- | --- | --- |
| Language | Node.js 22+ with TypeScript | `@actual-app/api` is a Node package |
| Browser automation | Playwright (Chromium), persisted context | Sign-in and code screens need a real browser |
| HTTP | Native `fetch` with the session token | The JSON API works from a script |
| Actual | `@actual-app/api`, pinned to the server's version | Official client; dedup via `importTransactions` |
| State | SQLite (`better-sqlite3`) | Run history and status |
| Alerts | ntfy (Telegram optional) + healthchecks.io | Push to phone; dead-man's switch |
| Scheduling | `node-cron` in the container | One container, no host cron |
| Tests | Vitest with recorded sample JSON | Transform and dedup logic offline |

## Core logic

Each run follows the same steps, and any failure stops the run and sends an alert rather than importing partial data.

1. **Start the browser** with a saved profile (cookies and local storage persisted in a Docker volume) so Simplii recognises the device.
2. **Get a session.** If the saved session is still valid (GET `/sessions` returns 200), reuse it. Otherwise sign in through the real sign-in page with Playwright.
3. **Handle a code request.** If the page asks for a code: choose the configured channel (SMS), send a push saying "Simplii code needed", and wait up to 10 minutes for the reply (via the alert channel or a small `/otvc` endpoint). No reply → abort and alert.
4. **Read the token** from `sessionStorage['ebanking:session_token']`.
5. **List accounts** and keep the ones mapped in config.
6. **For each account, work out the window:** from = (latest imported date for that account in Actual) − 7 days of overlap, or the configured start date on the first run; to = today. Cap at 13 months back.
7. **Fetch transactions** from the JSON API, paging by 100 until `meta.hasNext` is false. Split the range by the run's \`chunk\` setting: \`weekly\` (7-day windows, the default) or \`all\` (whole range at once), so the two can be compared when transactions go missing.
8. **Transform** each posted transaction into an Actual transaction (see Data formats), with `cleared: true`.
9. **Import** with `@actual-app/api` `importTransactions(accountId, txns)`: it skips any `imported_id` already present and runs Actual's rules.
10. **Verify:** compare Simplii's balance with the Actual account balance. A mismatch triggers a warning alert with both figures.
11. **Record** the run (time, counts added/updated, status) and send a success heartbeat.

**Alerting.** Every alert goes to a push service (ntfy, self-hosted or ntfy.sh; Telegram as an alternative). Alerts fire on:

- sign-in failure or an unexpected page (likely a Simplii redesign);
- a code being needed (actionable);
- an API error or a balance mismatch;
- no successful run for 48 hours, sent by an external dead-man's switch (for example healthchecks.io) so it fires even if the container is down.

**Schedule.** Daily at a random time between 06:00 and 08:00 local, plus a manual "run now" command. Simplii sessions time out quickly, so no long-lived login is kept between runs.

## Configuration, security and deployment

The importer runs as one container beside the existing Actual container on the Linux server, with secrets in files that only it can read.

**Configuration** (`config.yml` plus Docker secrets)

| Setting | Example | Where |
| --- | --- | --- |
| Simplii card number, password | — | Docker secret files |
| Actual server URL, password, sync ID, encryption password | `http://actual:5006` | Docker secrets / env |
| Account map | Simplii last 4 `7993` → Actual account "Chequing" | `config.yml` |
| First-run start date | `2026-01-01` | `config.yml` |
| Overlap days | `7` | `config.yml` |
| Code channel | `SMS` | `config.yml` |
| ntfy topic URL, healthcheck URL | — | env |
| Schedule | `0 6 * * *` + random delay | env |

### Security rules

- Bank credentials live only in Docker secret files (mode 0400), never in logs, the repo or the image.
- Logs mask card numbers and account numbers to their last 4 digits and never print tokens.
- The browser profile volume is treated as a secret: it holds a live device identity.
- No inbound port is exposed to the internet; the optional `/otvc` endpoint listens on the LAN or Tailscale only.
- The tool only reads: no transfers, payments or setting changes are ever coded.
- Pin `@actual-app/api` to the server's Actual version, since a mismatch stops budgets from opening.

### Deployment

- Image based on the official Playwright image (Chromium included), Node 22+ (`@actual-app/api` 26.12.0 requires Node >= 22).
- `docker-compose.yml` service `simplii-importer` on the same network as `actual`; volumes for `browser-profile/` and `state/` (run history in SQLite).
- Commands: `run` (scheduled), `run --dry-run` (fetch and print, no import), `login` (interactive first sign-in to register the device), `status`.

## Risks and open questions

The largest risk is sign-in: a code may be needed often, and bot detection could block an automated browser.

### Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Code required on many sign-ins | A run waits on the owner | Persisted browser profile; push asks for the code; measure how often in milestone 2 |
| Bot detection (fingerprinting via `profilingId`) | Automated sign-in blocked | Real headed-capable Chromium, persisted profile, human-like pacing, one run a day |
| Simplii changes its pages or API | Run fails | Alert on any unexpected page or response; selectors and endpoints in one module |
| Chequing `id` changes over time | Duplicates in Actual | Test stability across days before relying on it; fall back to amount + date + description hash |
| Actual's fuzzy matching merges look-alike transactions (same day, amount, payee) | Missing transactions | A known Actual issue ([#2562](https://github.com/actualbudget/actual/issues/2562)); always send `imported_id`; check balances after import |
| Electronic access agreement | Liability for losses from credential use | Read-only tool on own hardware; owner accepts this risk knowingly (not legal advice) |

### Open questions

- [ ] Was the code at this sign-in a one-off for a new device, or does Simplii ask every time? Test across several days.
- [ ] Does the chequing `id` stay the same over days and weeks?
- [ ] What caused the original "more than a week misses transactions" problem? A 6-week range returned all 110 transactions in both QFX and JSON, so look-alike merging in Actual is the leading suspect.
- [ ] How does the JSON API show pending Visa transactions, and do they change ID when they post?
- [ ] How long does a session last idle, and does the GET `/sessions` refresh extend it?
- [ ] Is there a "remember this device" option on the code screen?

## Control API

A small HTTP API inside the container gives manual control over sign-in and every import, so problems can be spotted and re-runs done without touching code. The scheduler in phase 2 calls the same import function as `POST /imports`.

| Method and path | Does | Key inputs |
| --- | --- | --- |
| GET `/health` | Liveness and last run result | — |
| GET `/session` | Whether a Simplii session is active, and since when | — |
| POST `/session/login` | Starts sign-in (headed browser in phase 1, automated in phase 2); returns `signed_in` or `code_needed` | — |
| POST `/session/otvc` | Submits a verification code | `code` |
| POST `/session/logout` | Signs out of Simplii and clears the token | — |
| GET `/accounts` | Mapped accounts with Simplii balance, Actual balance and latest imported date | — |
| POST `/imports` | Starts an import run; returns a run id | see below |
| GET `/imports/{id}` | Run status, per-account counts (fetched, added, skipped as duplicates), errors; for a dry run, the transactions that would be added | — |
| GET `/imports` | Run history, newest first | `limit` |

### `POST /imports` body

| Field | Values | Default |
| --- | --- | --- |
| `accounts` | list of account keys (last 4 digits, e.g. `["7993"]`) or `"all"` | `"all"` |
| `mode` | `since_last`: from the latest transaction in Actual (minus the overlap) to today · `range`: from `from` to `to` | `since_last` |
| `from`, `to` | `YYYY-MM-DD`, only with `mode: range` | — |
| `chunk` | `weekly`: 7-day windows · `all`: the whole range at once (still paged by 100) | `weekly` |
| `dryRun` | `true`: fetch and match against Actual, change nothing | `false` |

### Rules

- One run at a time: a second `POST /imports` while one runs returns 409.
- Every call needs an API key header; the API listens on the LAN or Tailscale only.
- A run that needs a session and has none returns `code_needed` or `login_required` instead of failing silently.
- Built with Fastify; request bodies validated with a schema.

## Phases and milestones

The project ships in four phases, and each ends with a working product. Phase 1 already replaces the manual routine; phase 2 removes the last manual step; phases 3 and 4 add a web UI and other banks.

### Phase 1: Manual-assist importer

**MVP:** call POST /imports (or one command), sign in yourself in the browser window it opens, and every new transaction for the four accounts lands in Actual with no duplicates.

1. **Project setup.** Node 22+ and TypeScript repo, ESLint, `.env.example`, `config.yml` schema, Docker secrets layout, `.gitignore` for secrets and the profile.
2. **Manual-assist sign-in.** Playwright opens Simplii headed with a persisted profile; you sign in; the script reads the session token and calls GET `/accounts`. Log how often a code is asked for.
3. **Simplii API client.** Typed functions for sessions, accounts and paged transactions, with retries and masked logging; `--dry-run` prints a week of transactions.
4. **Transform and IDs.** Map JSON to Actual transactions (amount in cents, payee, notes, `imported_id`); unit tests built from the recon samples.
5. **Actual import.** `@actual-app/api` init, account map, `importTransactions`, balance check; first real import into a test budget copy.
6. **Sync windows and state.** Latest-date lookup, overlap, `weekly` and `all` chunking, 13-month cap, SQLite run history; prove that re-runs add zero duplicates.
7. **Control API.** Fastify server with the session, accounts and imports endpoints (Control API, above), API key, one-run lock and dry run. Phase 1 is done when `POST /imports` with `mode: since_last` catches all four accounts up.

### Phase 2: Unattended daily sync

**MVP:** the container runs every morning on its own, asks for a code by push only when Simplii demands one, and alerts on any failure.

1. **Automated sign-in and codes.** Fill the sign-in form from secrets, detect the code screen, push for the code, accept the reply, time out cleanly.
2. **Alerts and health.** ntfy alerts for every failure type, a daily heartbeat to a dead-man's switch, and a `status` command.
3. **Containerize and schedule.** Dockerfile on the Playwright image, compose service beside Actual, cron schedule; run it for one week and compare against the bank.

### Phase 3: Web UI

**MVP:** a LAN-only page showing recent runs, per-account status and balances, with a box to enter a code and a Run now button. Milestones are planned when phase 2 ships.

### Phase 4: Other banks

**MVP:** one more bank behind a common provider interface (sign in, list accounts, fetch transactions), so Simplii becomes one provider of several. Which bank comes next is open.
