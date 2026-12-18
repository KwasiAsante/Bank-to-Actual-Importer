# Bank-to-Actual-Importer

A self-hosted service that signs in to your bank, pulls new transactions and imports them into a self-hosted [Actual Budget](https://actualbudget.org/), without duplicates. Simplii Financial is the first supported bank; others are planned.

> **Status: phase 1 in progress.** Configuration, secrets, logging and the command line are in place. The commands themselves (`run`, `login`, `status`, `serve`) are placeholders that say "not implemented yet" until their milestones land. Progress: [milestones](https://github.com/KwasiAsante/Bank-to-Actual-Importer/milestones).

The full design is in the [project spec](docs/Simplii%20to%20Actual%20Budget%20auto-importer%20project%20spec.md).

## Prerequisites

- **Node.js 24 or newer** (`.nvmrc` pins the exact version used for development and CI). Node 22 is not supported: it reaches end-of-life in April 2027, and on 22.12 and 22.13 `@actual-app/api`'s database driver (better-sqlite3) crashes.
- **npm** (comes with Node).
- **An Actual Budget server, version 26.12.0.** `@actual-app/api` is pinned to the same version; a mismatch stops budgets from opening. A *copy* of your budget is recommended while developing.
- **A Simplii Financial online banking account** (for the import itself, not for running the tests).

## Quick start (development)

```sh
git clone https://github.com/KwasiAsante/Bank-to-Actual-Importer.git
cd Bank-to-Actual-Importer
npm ci          # install the exact versions in package-lock.json
npm test        # all tests run offline; no config or secrets needed
```

Then set up your local configuration:

```sh
cp .env.example .env
cp config.example.yml config.yml
```

1. In **`.env`**, set at least:
   - `ACTUAL_SERVER_URL`: your Actual server, e.g. `http://localhost:5006`
   - `ACTUAL_SYNC_ID`: in Actual, *Settings → Show advanced settings → Sync ID*
   - `ACTUAL_PASSWORD`: the password you use to log in to the Actual server
2. In **`config.yml`**, map each Simplii account (last 4 digits of the account number) to the Actual account it imports into. Delete the example entries you don't use: every entry needs real values. Accounts not listed are skipped.
3. Check it loads:

   ```sh
   npm run cli -- status
   ```

   A configuration problem prints `Startup failed:` and what to fix. A working setup currently logs a JSON line with `"msg":"status is not implemented yet"` (and exits 1, as every placeholder command does).

## Configuration

Settings come from three places:

| What | Where | Example |
| --- | --- | --- |
| Accounts, start date, overlap, code channel | `config.yml` | see [config.example.yml](config.example.yml) |
| Server URLs, paths, port, log level | environment variables (`.env` locally) | see [.env.example](.env.example) |
| Passwords, card number, API key | Docker secret files, or env vars locally | see [Secrets](#secrets) |

### `config.yml`

| Field | Meaning |
| --- | --- |
| `banks[].name` | Bank provider: `simplii` |
| `banks[].startDate` | First-run start date (`YYYY-MM-DD`), used when an account has nothing in Actual yet. Simplii keeps 13 months. |
| `banks[].overlapDays` | Days re-fetched before the newest transaction already in Actual (default `7`). Safe: duplicates are skipped. |
| `banks[].otvcChannel` | Where Simplii sends the verification code: `SMS` or `EMAIL` |
| `banks[].accounts[].last4` | Last 4 digits of the Simplii account number, quoted (`"7993"`) |
| `banks[].accounts[].actualAccount` | Name of the Actual account to import into |

### Environment variables

Blank values (`KEY=`) count as unset, so the default applies. A variable set in your real environment wins over `.env`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `ACTUAL_SERVER_URL` | **required** | Actual server URL (http or https) |
| `ACTUAL_SYNC_ID` | **required** | Budget to import into |
| `ACTUAL_DATA_DIR` | `./actual-data` | Where the Actual API caches budget data |
| `CONFIG_PATH` | `./config.yml` | Path to `config.yml` |
| `STATE_DIR` | `./state` | Run history |
| `HOST` | `127.0.0.1` | Address the Control API listens on. Use a LAN/Tailscale address, or `0.0.0.0` inside Docker. Never expose it to the internet. |
| `PORT` | `3000` | Control API port |
| `LOG_LEVEL` | `info` | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent` |

### Secrets

| Secret file | Env var (local dev) | Needed for |
| --- | --- | --- |
| `actual_password` | `ACTUAL_PASSWORD` | Always |
| `actual_encryption_password` | `ACTUAL_ENCRYPTION_PASSWORD` | Only if your budget uses end-to-end encryption |
| `api_key` | `API_KEY` | The `serve` command (Control API) |
| `launcher_api_key` | — | The browser container's launcher (at least 32 characters); the importer uses it to open and close the browser (P1.7) |
| `simplii_card` | `SIMPLII_CARD` | Automated sign-in (phase 2) |
| `simplii_password` | `SIMPLII_PASSWORD` | Automated sign-in (phase 2) |

The app reads each secret from `/run/secrets/<secret file>` and falls back to the env var. A secret file wins over its env var.

- **Local development:** put secrets in `.env`. The `secrets/` folder is *not* read outside Docker.
- **Docker:** put each secret in `secrets/<name>.txt` (readable only by you, e.g. `chmod 400`). Compose mounts it at `/run/secrets/<name>`, named after the secret, not the file ([Docker docs](https://docs.docker.com/compose/how-tos/use-secrets/)):

  ```yaml
  services:
    simplii-importer:
      secrets: [actual_password, api_key]
  secrets:
    actual_password:
      file: ./secrets/actual_password.txt
    api_key:
      file: ./secrets/api_key.txt
  ```

## Run with Docker Compose

[compose.yaml](compose.yaml) runs two containers beside your existing Actual container:

| Service | What it is | Networks | Published |
| --- | --- | --- | --- |
| `simplii-importer` | The importer ([docker/importer/](docker/importer/)), as the non-root `node` user | `simplii` and Actual's network | nothing |
| `simplii-browser` | Chromium, the extension and noVNC ([docker/browser/](docker/browser/)), closed until the importer opens it | `simplii` only | noVNC on `127.0.0.1:${NOVNC_PORT:-6081}` |

1. **Find Actual's network:** `docker inspect <your actual container> --format '{{json .NetworkSettings.Networks}}'`. Put its name in `.env` as `ACTUAL_NETWORK`, and set `ACTUAL_SERVER_URL` to Actual's address on that network (for example `http://actual:5006`, using its container or service name) and `ACTUAL_SYNC_ID`.
2. **Config:** `cp config.example.yml config.yml` and map your accounts.
3. **Secrets:** create `secrets/actual_password.txt`, `secrets/api_key.txt` and `secrets/launcher_api_key.txt` (for the two keys, e.g. `head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > secrets/api_key.txt`). Then `chmod 400 secrets/*.txt`. Both containers run as uid 1000, so the files must be owned by uid 1000 (check with `id -u`).
4. `docker compose up -d --build`

Hardening, checked in CI by [check-compose.mjs](docker/check-compose.mjs):
- No port is published except noVNC, on 127.0.0.1.
- Neither container gets the Docker socket.
- Both drop all capabilities and set `no-new-privileges`. The browser adds back only `SYS_CHROOT`: its effective set stays empty, but Docker allows the `chroot` call that Chromium's sandbox makes inside its own user namespace only with it.
- Only the browser mounts its profile volume.
- The browser is not on Actual's network.

Until the Control API exists (P1.7, #47), the importer's `serve` command exits as "not implemented", so the importer container stops after starting. Its restart policy is `"no"` until then.

## Commands

```sh
npm run cli -- <command>
```

| Command | Does | Status |
| --- | --- | --- |
| `run` | Import new transactions into Actual | placeholder until P1.6 |
| `run --dry-run` | Fetch and show what would be imported; change nothing | placeholder until P1.3 |
| `login` | Open a browser to sign in to Simplii and register this device | placeholder until P1.2 |
| `status` | Show the result of the last run | placeholder until P1.6 |
| `serve` | Start the Control API (needs `api_key`) | placeholder until P1.7 |
| `help` | Show usage | works |

Exit codes: `0` success, `1` failure (configuration error or failed command), `2` bad command line.

After `npm run build`, the same commands run with `npm start -- <command>` (compiled `dist/`).

## Development

| Script | Does |
| --- | --- |
| `npm test` | Run the tests once (Vitest) |
| `npm run test:watch` | Re-run tests on change |
| `npm run coverage` | Tests with a coverage report |
| `npm run lint` / `npm run lint:fix` | ESLint |
| `npm run typecheck` | TypeScript without emitting files |
| `npm run build` | Compile to `dist/`, then build the extension |
| `npm run build:extension` | Build only the companion extension into `extension/dist/` |
| `npm run build:extension:dev` | Development build of the extension, with the masked-sample capture button ([fixtures/](fixtures/README.md)). Never deploy it |
| `npm run cli -- <command>` | Run a command once from source (loads `.env`) |
| `npm run dev -- <command>` | Same, but restarts on file changes |

### Companion extension

The extension lives in [extension/](extension/) (Manifest V3, TypeScript, bundled with esbuild). It may call only two hosts: `https://online.simplii.com` and the importer. The importer's address is fixed when the extension is built:

```sh
npm run build:extension                                          # importer at http://simplii-importer:3000 (the compose network)
IMPORTER_ORIGIN=http://127.0.0.1:3000 npm run build:extension    # another address
```

To try it in Chromium: `chrome://extensions` → Developer mode → **Load unpacked** → `extension/dist`. On first install it opens its options page: enter the importer URL and the Control API key (the importer's `api_key` secret). Both are kept in `chrome.storage.local` only. Google Chrome 137+ no longer accepts `--load-extension`, so the browser container uses Chromium.

### Browser container

[docker/browser/](docker/browser/) builds the browser image: Debian 13's Chromium with its sandbox, on a virtual screen viewed through noVNC, running as a non-root user, with the extension (the normal build, never the dev build) built in. Chromium has no remote-debugging switch, and VNC listens only inside the container; noVNC on port 6080 is the only way in.

```sh
docker build -f docker/browser/Dockerfile -t simplii-browser .                                     # from the repo root
docker build -f docker/browser/Dockerfile --build-arg IMPORTER_ORIGIN=http://host:3000 -t simplii-browser .   # another importer address
sh docker/browser/smoke-test.sh simplii-browser                                                    # the checks CI runs
node docker/browser/seccomp/make-profile.mjs                                                       # rebuild the seccomp profile
```

The container starts **closed**: only its launcher ([launcher.py](docker/browser/launcher/launcher.py)) runs. The importer opens the browser for a sync round and closes it afterwards, through the launcher's HTTP API on port 7070 of the containers' internal network, never published: `POST /open`, `POST /close`, `GET /status`, each with `Authorization: Bearer <launcher_api_key>`, plus `GET /health` without a key for Docker's health check. Open starts the virtual screen, VNC, noVNC and Chromium at Simplii's sign-on page. Close stops them all, killing Chromium if it doesn't exit within 5 seconds (also when it hangs). The browser also closes by itself when Chromium exits, or after 60 minutes open (`LAUNCHER_OPEN_LIMIT_MINUTES`). Neither container gets the Docker socket.

To try it by hand (the key file must be readable by the container's user, uid 1000):

```sh
docker run -d --name simplii-browser -p 127.0.0.1:6081:6080 --shm-size 1g \
  --security-opt seccomp=docker/browser/seccomp/chromium.json \
  -v simplii-profile:/home/browser/profile \
  -v "$PWD/secrets/launcher_api_key.txt:/run/secrets/launcher_api_key:ro" simplii-browser
docker exec simplii-browser /opt/launcher/launcher.py open     # then http://127.0.0.1:6081/vnc.html
docker exec simplii-browser /opt/launcher/launcher.py close
```

Run it with `--security-opt seccomp=docker/browser/seccomp/chromium.json`. Docker's default seccomp profile blocks the namespaces Chromium's sandbox needs; this profile is Docker's default plus exactly four namespace calls (`clone` with a new user namespace; with new user, PID and network namespaces; with a new PID namespace; and `unshare` of the user namespace). Never use `seccomp=unconfined` or `--no-sandbox`. The profile is generated by [make-profile.mjs](docker/browser/seccomp/make-profile.mjs) from Docker's own default for the Docker version in use; to move to another version, replace `moby-default.json` and run it again. The compose file that runs the container next to the importer comes with #74.

**Workflow.** Changes go through a pull request into `main`. CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs lint, typecheck, tests and the extension build on the `.nvmrc` Node version (that check must pass before a PR can merge), and builds and checks the browser image.

## Never commit these

They hold credentials, a live device identity or financial data. All are already in `.gitignore`; keep it that way.

| Path | Holds |
| --- | --- |
| `.env`, `.env.*` (except `.env.example`) | Local settings and secrets |
| `config.yml` | Your account mapping |
| `secrets/*` (except `.gitkeep`) | Docker secret files |
| `browser-profile/` | Browser profile from early sign-in tests; holds Simplii cookies: treat it like a password |
| `state/`, `*.sqlite*` | Run history |
| `actual-data/` | Cached copy of your budget |

## Security

- Credentials stay on your own server: in Docker secret files or your local `.env`, never in the repo or the image.
- Logs mask card and account numbers to their last 4 digits and never print passwords, tokens or codes.
- The importer only reads from the bank. It never makes transfers, payments or setting changes.
