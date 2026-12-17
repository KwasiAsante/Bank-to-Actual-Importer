# Spike: Chromium in Docker, signed in by hand through noVNC

A throwaway test, not part of the product. It answers one question: **does Simplii accept a sign-in from a browser running inside a Docker container on the server**, when a person signs in through a remote view of that browser?

Background: Simplii refuses sign-in (HTTP 403) from any browser started for remote control, such as Playwright or Chrome with `--remote-debugging-port`. A normal browser with an ordinary extension is accepted. See the spec, "Recon update, Dec 16, 2026".

## What's in the container

- **Debian bookworm with Chromium.** Ubuntu 22.04's Chromium is a snap, which doesn't run well in Docker.
- **A virtual screen (Xvfb) and window manager (fluxbox).** NumLock is turned on at start.
- **x11vnc**, listening only inside the container, and **noVNC**, a web page that shows the screen and sends your keyboard and mouse to it.
- **Chromium**, started on Simplii's sign-on page with the proof extension (`extension/`) and **no remote-debugging switch**.
- **A non-root user**, with Chromium's sandbox on.

The proof extension only reads. After you sign in, it shows counts, HTTP statuses and field names in a box on the page: no tokens, card numbers or account numbers. It sends nothing anywhere.

## Result so far

| Where | Date | `POST /sessions` | Extension |
| --- | --- | --- | --- |
| Dev PC, Docker Desktop (Windows) | Dec 17, 2026 | 401, then the code page | 7 accounts, 82 transactions (30 days) |
| Server (Ubuntu 22.04, Docker 29.10) | Dec 17, 2026 | Signed in (code page passed) | 7 accounts, 85 transactions (30 days) |

## Run it on the server

```sh
git fetch origin && git checkout spike/server-browser
cd spikes/server-browser
docker compose up --build
```

The noVNC page listens on `127.0.0.1:6081` on the server only (6080 is taken by the server's own desktop noVNC). Nothing is reachable from the LAN or the internet. Open it in one of two ways:

- **On the server's desktop:** browse to http://127.0.0.1:6081/vnc.html
- **From another computer, over SSH:**
  ```sh
  ssh -L 6081:127.0.0.1:6081 kwasi@kwasi-server
  ```
  Then browse to http://127.0.0.1:6081/vnc.html on that computer.

Click **Connect**: Chromium is on Simplii's sign-on page.

## The test

1. In the remote Chromium, open DevTools (F12) and go to **Network**.
2. Sign in.
3. Note the status of `POST …/ebm-anp/api/v1/json/sessions`:
   - **401** and the code page: accepted. Finish the code or push approval, then wait about 3 seconds on the accounts page.
   - **403**: refused.
4. Copy the text of the "Simplii proof" box, add it to the PR, and sign out.

## Clean up

The profile volume holds Simplii cookies. Remove it when done:

```sh
docker compose down -v
```

## Known shortcuts (test only)

- `seccomp=unconfined`: Docker's default seccomp filter blocks the Linux namespaces Chromium's sandbox needs. This keeps the sandbox **on**, unlike `--no-sandbox`. Production would use a narrow seccomp profile instead.
- `x11vnc -nopw`: no VNC password, because VNC is reachable only inside the container and noVNC only on `127.0.0.1`. Remote access in production would need TLS and its own login.
- Chromium 156 from Debian is a few versions behind Google Chrome.
