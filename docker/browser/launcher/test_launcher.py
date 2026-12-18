"""Tests for the launcher (POSIX only):  python3 -m unittest discover -s docker/browser/launcher -v
Real processes stand in for the browser stack: `sleep`, and Python one-liners that ignore
SIGTERM or exit at once."""

import contextlib
import io
import json
import os
import signal
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(__file__))
import launcher  # noqa: E402

PY = sys.executable
SLEEP = [PY, "-c", "import time; time.sleep(600)"]
IGNORES_TERM = [PY, "-c", "import signal, time; signal.signal(signal.SIGTERM, signal.SIG_IGN); time.sleep(600)"]
EXITS_AT_ONCE = [PY, "-c", "raise SystemExit(3)"]
KEY = "k" * 40


def stack(chromium=SLEEP, novnc=SLEEP):
    return [("xvfb", SLEEP), ("fluxbox", SLEEP), ("x11vnc", SLEEP), ("novnc", novnc), ("chromium", chromium)]


def alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    # A zombie (exited, not yet reaped) counts as gone.
    try:
        with open(f"/proc/{pid}/stat") as f:
            return f.read().split(")")[-1].split()[0] != "Z"
    except OSError:
        return True


def make(**kwargs):
    options = {"stack": stack(), "ready": lambda: True, "sweep": lambda: [], "term_grace": 0.5}
    options.update(kwargs)
    return launcher.Launcher(**options)


@contextlib.contextmanager
def quiet():
    with contextlib.redirect_stdout(io.StringIO()) as out:
        yield out


class LauncherTests(unittest.TestCase):
    def test_starts_closed(self):
        self.assertEqual(make().status()["state"], "closed")

    def test_open_starts_the_stack_in_order_and_close_stops_it(self):
        lch = make()
        with quiet():
            self.assertEqual(lch.open()["state"], "open")
            procs = list(lch._procs)
            self.assertEqual([name for name, _ in procs], ["xvfb", "fluxbox", "x11vnc", "novnc", "chromium"])
            self.assertTrue(all(alive(p.pid) for _, p in procs))
            status = lch.close()
        self.assertEqual(status["state"], "closed")
        self.assertEqual(status["reason"], "asked to close")
        self.assertFalse(any(alive(p.pid) for _, p in procs))

    def test_open_and_close_twice_is_fine(self):
        lch = make()
        with quiet():
            lch.open()
            first = [p.pid for _, p in lch._procs]
            lch.open()
            self.assertEqual([p.pid for _, p in lch._procs], first)
            lch.close()
            self.assertEqual(lch.close()["state"], "closed")

    def test_close_kills_a_chromium_that_ignores_sigterm(self):
        lch = make(stack=stack(chromium=IGNORES_TERM))
        with quiet() as out:
            lch.open()
            pid = dict(lch._procs)["chromium"].pid
            started = time.monotonic()
            lch.close()
        self.assertFalse(alive(pid))
        self.assertLess(time.monotonic() - started, 5)
        self.assertIn("chromium did not exit after SIGTERM; killing it", out.getvalue())

    def test_close_kills_a_frozen_chromium(self):
        lch = make()
        with quiet():
            lch.open()
            pid = dict(lch._procs)["chromium"].pid
            os.kill(pid, signal.SIGSTOP)  # hung: it can't handle any signal but SIGKILL
            lch.close()
        self.assertFalse(alive(pid))

    def test_close_sweeps_leftover_chromium_processes(self):
        stray = launcher.subprocess.Popen(SLEEP, start_new_session=True)
        lch = make(sweep=lambda: [stray.pid])
        with quiet():
            lch.open()
            lch.close()
        stray.wait(timeout=5)
        self.assertEqual(stray.returncode, -signal.SIGKILL)

    def test_check_closes_when_chromium_exits_by_itself(self):
        lch = make()
        with quiet():
            lch.open()
            procs = list(lch._procs)
            chromium = dict(procs)["chromium"]
            chromium.kill()
            chromium.wait()
            lch.check()
        self.assertEqual(lch.status(), {"state": "closed", "since": lch.status()["since"], "reason": "chromium exited"})
        self.assertFalse(any(alive(p.pid) for _, p in procs))

    def test_check_closes_after_the_open_time_limit(self):
        lch = make(open_limit_seconds=0)
        with quiet():
            lch.open()
            time.sleep(0.05)
            lch.check()
        self.assertEqual(lch.status()["state"], "closed")
        self.assertIn("open longer than", lch.status()["reason"])

    def test_a_failed_open_stops_what_started(self):
        lch = make(stack=stack(novnc=EXITS_AT_ONCE))
        with quiet():
            with self.assertRaises(RuntimeError):
                lch.open()
        status = lch.status()
        self.assertEqual(status["state"], "closed")
        self.assertIn("novnc exited at start", status["reason"])
        self.assertEqual(lch._procs, [])

    def test_open_fails_when_the_screen_does_not_start(self):
        lch = make(ready=lambda: False)
        with quiet():
            with self.assertRaises(RuntimeError):
                lch.open()
        self.assertEqual(lch.status()["state"], "closed")


class HttpTests(unittest.TestCase):
    def setUp(self):
        self.launcher = make()
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), launcher.make_handler(self.launcher, KEY))
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.out = io.StringIO()
        self._redirect = contextlib.redirect_stdout(self.out)
        self._redirect.__enter__()
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.launcher.close()
        self.server.shutdown()
        self.server.server_close()
        self._redirect.__exit__(None, None, None)

    def call(self, method, path, key=KEY):
        headers = {"Authorization": f"Bearer {key}"} if key is not None else {}
        request = urllib.request.Request(self.base + path, method=method, headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def test_health_needs_no_key_and_says_nothing_else(self):
        self.assertEqual(self.call("GET", "/health", key=None), (200, {"ok": True}))

    def test_every_other_call_needs_the_key(self):
        for method, path in (("GET", "/status"), ("POST", "/open"), ("POST", "/close")):
            self.assertEqual(self.call(method, path, key=None)[0], 401)
            self.assertEqual(self.call(method, path, key="wrong" * 10)[0], 401)
        self.assertEqual(self.launcher.status()["state"], "closed")

    def test_open_status_close(self):
        self.assertEqual(self.call("POST", "/open")[1]["state"], "open")
        self.assertEqual(self.call("GET", "/status")[1]["state"], "open")
        self.assertEqual(self.call("POST", "/close")[1]["state"], "closed")

    def test_unknown_paths_and_wrong_methods(self):
        self.assertEqual(self.call("GET", "/nope")[0], 404)
        self.assertEqual(self.call("GET", "/open")[0], 405)
        self.assertEqual(self.call("DELETE", "/status")[0], 405)

    def test_the_key_never_reaches_the_log(self):
        self.call("GET", "/status")
        self.call("POST", "/open", key="x" * 40)
        logged = self.out.getvalue()
        self.assertIn("GET /status -> 200", logged)
        self.assertNotIn(KEY, logged)
        self.assertNotIn("x" * 40, logged)


class KeyTests(unittest.TestCase):
    def test_reads_and_trims_the_key(self):
        with tempfile.NamedTemporaryFile("w", delete=False) as f:
            f.write(KEY + "\n")
        try:
            self.assertEqual(launcher.read_key(f.name), KEY)
        finally:
            os.remove(f.name)

    def test_refuses_a_short_or_missing_key(self):
        with tempfile.NamedTemporaryFile("w", delete=False) as f:
            f.write("short")
        try:
            with self.assertRaises(SystemExit) as error:
                launcher.read_key(f.name)
            self.assertNotIn("short", str(error.exception))
        finally:
            os.remove(f.name)
        with self.assertRaises(SystemExit):
            launcher.read_key("/nonexistent/launcher_api_key")


if __name__ == "__main__":
    unittest.main()
