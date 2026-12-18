#!/usr/bin/env python3
"""The browser container's launcher (#73): the importer calls it to open and close Chromium,
so neither container needs the Docker socket (spec: Architecture and tech stack).

While closed, nothing but this launcher runs: no virtual screen, no VNC, no noVNC. Open
starts the virtual screen, window manager, VNC (container-local), noVNC and Chromium; close
stops them all, killing Chromium if it doesn't exit in time (even if it hangs).

HTTP API, on the containers' internal network only (never published):
  GET  /health   no key; {"ok": true}, for Docker's health check
  GET  /status   {"state": "closed"|"open", "since": ISO time, "reason": why it last closed}
  POST /open     opens the browser at Simplii's sign-on page; already open is fine
  POST /close    closes it; already closed is fine
Every call but /health needs "Authorization: Bearer <key>"; the key is read from a file
(Docker secret launcher_api_key), never logged.

CLI, inside the container:  launcher.py [serve] | open | close | status
Standard library only: Python 3 is already in the image (websockify needs it).
"""

import hmac
import json
import os
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SIGN_ON = "https://online.simplii.com/ebm-resources/public/simplii/online-banking/client/index.html#/auth/signon"
DISPLAY = ":99"
PROFILE = "/home/browser/profile"
EXTENSION = "/opt/simplii-extension"
MIN_KEY_LENGTH = 32


def log(message):
    print(f"[launcher] {message}", flush=True)


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def default_stack():
    """The processes an open browser needs, in start order (Chromium last)."""
    return [
        ("xvfb", ["Xvfb", DISPLAY, "-screen", "0", "1366x900x24", "-nolisten", "tcp"]),
        ("fluxbox", ["fluxbox"]),
        # VNC listens only inside the container (-localhost); noVNC is the only way in.
        ("x11vnc", ["x11vnc", "-display", DISPLAY, "-localhost", "-forever", "-shared", "-nopw", "-quiet", "-rfbport", "5900"]),
        ("novnc", ["websockify", "--web", "/usr/share/novnc", "6080", "localhost:5900"]),
        # Plain Chromium: no remote-debugging switch (Simplii refuses debug-enabled browsers),
        # its sandbox on, and only the companion extension.
        ("chromium", [
            "chromium", f"--user-data-dir={PROFILE}", "--no-first-run",
            f"--load-extension={EXTENSION}", f"--disable-extensions-except={EXTENSION}",
            "--start-maximized", SIGN_ON,
        ]),
    ]


def wait_for_display(timeout=10.0):
    """Xvfb is ready when its socket exists."""
    socket = f"/tmp/.X11-unix/X{DISPLAY.lstrip(':')}"
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if os.path.exists(socket):
            return True
        time.sleep(0.1)
    return False


def chromium_pids():
    """Every Chromium process in the container, including sandboxed ones in their own namespaces."""
    pids = []
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        try:
            with open(f"/proc/{entry}/cmdline", "rb") as f:
                argv0 = f.read().split(b"\0", 1)[0]
        except OSError:
            continue
        if argv0.endswith(b"/chromium") or argv0 == b"chromium" or b"/chromium/chrom" in argv0:
            pids.append(int(entry))
    return pids


class Launcher:
    """Opens and closes the browser stack. Thread-safe: one open or close at a time."""

    def __init__(self, stack=None, open_limit_seconds=3600, term_grace=5.0, ready=wait_for_display, sweep=chromium_pids):
        self._stack = stack if stack is not None else default_stack()
        self._open_limit = open_limit_seconds
        self._term_grace = term_grace
        self._ready = ready
        self._sweep = sweep
        self._lock = threading.Lock()
        self._procs = []  # (name, Popen), in start order
        self._state = "closed"
        self._since = now_iso()
        self._opened_at = 0.0
        self._reason = None

    def status(self):
        with self._lock:
            result = {"state": self._state, "since": self._since}
            if self._reason:
                result["reason"] = self._reason
            return result

    def open(self):
        with self._lock:
            if self._state == "open":
                return self._status_locked()
            log("opening the browser")
            self._clear_profile_locks()
            env = dict(os.environ, DISPLAY=DISPLAY)
            try:
                for name, argv in self._stack:
                    # Own session per process, so a close can signal it and everything it started.
                    proc = subprocess.Popen(argv, env=env, stdin=subprocess.DEVNULL, start_new_session=True)
                    self._procs.append((name, proc))
                    if name == "xvfb" and not self._ready():
                        raise RuntimeError("the virtual screen did not start")
                threading.Thread(target=self._numlock_on, args=(env,), daemon=True).start()
                time.sleep(0.5)
                for name, proc in self._procs:
                    if proc.poll() is not None:
                        raise RuntimeError(f"{name} exited at start (code {proc.returncode})")
            except Exception as error:  # noqa: BLE001 - any failure: stop what started
                log(f"open failed: {error}")
                self._stop_all_locked()
                self._set_locked("closed", f"open failed: {error}")
                raise
            self._opened_at = time.monotonic()
            self._set_locked("open", None)
            log("browser open")
            return self._status_locked()

    def close(self, reason="asked to close"):
        with self._lock:
            if self._state == "closed":
                return self._status_locked()
            log(f"closing the browser ({reason})")
            self._stop_all_locked()
            self._set_locked("closed", reason)
            log("browser closed")
            return self._status_locked()

    def check(self):
        """Called every second: close if Chromium exited by itself or the open time limit passed."""
        reason = None
        with self._lock:
            if self._state != "open":
                return
            chromium = dict(self._procs).get("chromium")
            if chromium is not None and chromium.poll() is not None:
                reason = "chromium exited"
            elif time.monotonic() - self._opened_at > self._open_limit:
                reason = f"open longer than {self._open_limit // 60} minutes"
        if reason:
            self.close(reason)

    # ── internals (call with the lock held) ──

    def _status_locked(self):
        result = {"state": self._state, "since": self._since}
        if self._reason:
            result["reason"] = self._reason
        return result

    def _set_locked(self, state, reason):
        self._state = state
        self._since = now_iso()
        self._reason = reason

    def _stop_all_locked(self):
        # Chromium first, then the display stack in reverse start order.
        for name, proc in reversed(self._procs):
            self._stop(name, proc)
        self._procs = []
        # Anything left of Chromium (e.g. sandboxed children that changed session) is killed.
        for pid in self._sweep():
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        self._clear_display_locks()

    def _stop(self, name, proc):
        if proc.poll() is not None:
            return
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError:
            return
        try:
            proc.wait(timeout=self._term_grace)
            return
        except subprocess.TimeoutExpired:
            log(f"{name} did not exit after SIGTERM; killing it")
        try:
            os.killpg(proc.pid, signal.SIGKILL)  # works on a hung or stopped process too
        except ProcessLookupError:
            pass
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            log(f"{name} is still there after SIGKILL")

    def _numlock_on(self, env):
        # Run once the screen and window manager are up; run earlier, the setting doesn't stick.
        time.sleep(3)
        try:
            subprocess.run(["numlockx", "on"], env=env, timeout=5, check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except (OSError, subprocess.TimeoutExpired):
            pass

    @staticmethod
    def _clear_profile_locks():
        # No Chromium runs while closed, so a lock left by a killed one is stale.
        for name in ("SingletonLock", "SingletonSocket", "SingletonCookie"):
            path = os.path.join(PROFILE, name)
            if os.path.lexists(path):
                try:
                    os.remove(path)
                except OSError:
                    pass

    @staticmethod
    def _clear_display_locks():
        number = DISPLAY.lstrip(":")
        for path in (f"/tmp/.X{number}-lock", f"/tmp/.X11-unix/X{number}"):
            if os.path.lexists(path):
                try:
                    os.remove(path)
                except OSError:
                    pass


def make_handler(launcher, key):
    expected = f"Bearer {key}".encode()

    class Handler(BaseHTTPRequestHandler):
        server_version = "launcher"
        sys_version = ""

        def log_message(self, format, *args):  # noqa: A002 - the base class's name
            # Method and path only: never headers (the key) or bodies. Health checks (every 30 s) aren't logged.
            path = self.path.split("?")[0]
            if path != "/health":
                log(f"{self.command} {path} -> {getattr(self, '_code', '?')}")

        def _send(self, code, body):
            self._code = code
            data = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def _authorized(self):
            given = (self.headers.get("Authorization") or "").encode()
            return hmac.compare_digest(given, expected)

        def _route(self, method):
            path = self.path.split("?")[0]
            routes = {"/health": ("GET",), "/status": ("GET",), "/open": ("POST",), "/close": ("POST",)}
            if path not in routes:
                return self._send(404, {"error": "not found"})
            if method not in routes[path]:
                return self._send(405, {"error": "method not allowed"})
            if path == "/health":
                return self._send(200, {"ok": True})
            if not self._authorized():
                return self._send(401, {"error": "missing or wrong key"})
            try:
                if path == "/status":
                    return self._send(200, launcher.status())
                if path == "/open":
                    return self._send(200, launcher.open())
                return self._send(200, launcher.close())
            except Exception as error:  # noqa: BLE001
                return self._send(500, {"error": str(error)})

        def do_GET(self):  # noqa: N802 - http.server's naming
            self._route("GET")

        def do_POST(self):  # noqa: N802
            self._route("POST")

        def do_PUT(self):  # noqa: N802
            self._route("PUT")

        def do_DELETE(self):  # noqa: N802
            self._route("DELETE")

    return Handler


def read_key(path):
    try:
        with open(path, encoding="utf-8") as f:
            key = f.read().strip()
    except OSError as error:
        raise SystemExit(f"[launcher] can't read the API key file {path}: {error.strerror}")
    if len(key) < MIN_KEY_LENGTH:
        raise SystemExit(f"[launcher] the API key in {path} must be at least {MIN_KEY_LENGTH} characters")
    return key


def serve(key):
    host = os.environ.get("LAUNCHER_HOST", "0.0.0.0")
    port = int(os.environ.get("LAUNCHER_PORT", "7070"))
    limit = int(os.environ.get("LAUNCHER_OPEN_LIMIT_MINUTES", "60")) * 60
    launcher = Launcher(open_limit_seconds=limit)
    server = ThreadingHTTPServer((host, port), make_handler(launcher, key))
    server.daemon_threads = True

    def watch():
        while True:
            time.sleep(1)
            try:
                launcher.check()
            except Exception as error:  # noqa: BLE001
                log(f"check failed: {error}")

    threading.Thread(target=watch, daemon=True).start()

    def stop(signum, frame):
        log("stopping")
        launcher.close("container stopping")
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    log(f"listening on {host}:{port}; browser closed until asked to open")
    server.serve_forever()


def cli(command, key):
    port = int(os.environ.get("LAUNCHER_PORT", "7070"))
    method = "GET" if command == "status" else "POST"
    request = urllib.request.Request(f"http://127.0.0.1:{port}/{command}", method=method, headers={"Authorization": f"Bearer {key}"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            print(response.read().decode())
    except urllib.error.HTTPError as error:
        print(error.read().decode(), file=sys.stderr)
        raise SystemExit(1)


def main(argv):
    command = argv[1] if len(argv) > 1 else "serve"
    if command not in ("serve", "open", "close", "status"):
        raise SystemExit("usage: launcher.py [serve|open|close|status]")
    key = read_key(os.environ.get("LAUNCHER_API_KEY_FILE", "/run/secrets/launcher_api_key"))
    if command == "serve":
        serve(key)
    else:
        cli(command, key)


if __name__ == "__main__":
    main(sys.argv)
