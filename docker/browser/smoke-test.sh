#!/bin/sh
# Checks a built browser image (CI and by hand), from the repo root:
#   sh docker/browser/smoke-test.sh simplii-browser
# Starts it under the narrow seccomp profile with a throwaway launcher key, then checks:
# - it starts closed (no Chromium, no noVNC), and the launcher refuses calls without the key
# - after open: Chromium runs as non-root with the extension and no remote debugging, its
#   sandbox is really on (renderers in their own namespaces, under Chromium's own seccomp
#   filter), the extension is not a dev build, noVNC answers on the network, VNC does not
# - close takes everything down even when Chromium is frozen, and it opens again after
set -eu

IMAGE="${1:-simplii-browser}"
SECCOMP="${2:-docker/browser/seccomp/chromium.json}"
NET="simplii-smoke-$$"
NAME="simplii-browser-smoke-$$"
KEYFILE=""

cleanup() {
  [ -z "$KEYFILE" ] || rm -f "$KEYFILE"
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; docker logs "$NAME" 2>&1 | tail -n 30 >&2 || true; exit 1; }

docker network create "$NET" >/dev/null
[ -f "$SECCOMP" ] || { echo "FAIL: no seccomp profile at $SECCOMP" >&2; exit 1; }
# A throwaway key, copied in before the container starts (works the same on any host).
KEY=$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')
KEYFILE=$(mktemp ./.smoke-launcher-key.XXXXXX)  # relative: valid for the docker CLI on any host
printf '%s' "$KEY" > "$KEYFILE"
# docker cp makes it root-owned and keeps the mode: the container's user must be able to read it.
chmod 644 "$KEYFILE"
# The same hardening as compose.yaml: no capabilities but SYS_CHROOT (see there), no new privileges.
docker create --name "$NAME" --network "$NET" --shm-size 1g --security-opt "seccomp=$SECCOMP" \
  --cap-drop ALL --cap-add SYS_CHROOT --security-opt no-new-privileges:true \
  -e LAUNCHER_API_KEY_FILE=/tmp/launcher_api_key "$IMAGE" >/dev/null
docker cp "$KEYFILE" "$NAME:/tmp/launcher_api_key" >/dev/null
rm -f "$KEYFILE"
docker start "$NAME" >/dev/null

# Calls the launcher from another container on the network: api METHOD PATH [nokey] -> "CODE STATE"
api() {
  docker run --rm --network "$NET" --entrypoint python3 -e "K=$KEY" -e "M=$1" -e "U=http://$NAME:7070$2" -e "NOKEY=${3:-}" "$IMAGE" -c '
import json, os, urllib.request, urllib.error
h = {} if os.environ["NOKEY"] else {"Authorization": "Bearer " + os.environ["K"]}
r = urllib.request.Request(os.environ["U"], method=os.environ["M"], headers=h)
try:
    with urllib.request.urlopen(r, timeout=60) as res: code, body = res.status, json.load(res)
except urllib.error.HTTPError as e: code, body = e.code, json.load(e)
print(code, body.get("state", body.get("error", "")))'
}
probe() { docker run --rm --network "$NET" --entrypoint bash "$IMAGE" -c "timeout 3 bash -c '</dev/tcp/$NAME/$1'" >/dev/null 2>&1; }

i=0
until [ "$(docker inspect -f '{{.State.Health.Status}}' "$NAME" 2>/dev/null)" = healthy ] || api GET /health nokey >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -le 30 ] || fail "the launcher did not start"; sleep 1
done

[ "$(api GET /status)" = "200 closed" ] || fail "not closed at start: $(api GET /status)"
if docker exec "$NAME" pgrep -x chromium >/dev/null; then fail "Chromium runs while closed"; fi
if probe 6080; then fail "noVNC is reachable while closed"; fi
[ "$(api POST /open nokey)" = "401 missing or wrong key" ] || fail "open without the key was not refused"
[ "$(api GET /status)" = "200 closed" ] || fail "a refused open changed the state"
echo "ok: starts closed (no Chromium, no noVNC); calls without the key are refused"

[ "$(api POST /open)" = "200 open" ] || fail "open failed: $(api GET /status)"
sleep 4
docker exec "$NAME" pgrep -x chromium >/dev/null || fail "Chromium exited after starting"

ARGS=$(docker exec "$NAME" sh -c 'for p in $(pgrep -x chromium); do tr "\0" " " < /proc/$p/cmdline; echo; done')
echo "$ARGS" | grep -q -- "--load-extension=/opt/simplii-extension" || fail "Chromium is not loading the extension"
if echo "$ARGS" | grep -q -- "remote-debugging"; then fail "Chromium has a remote-debugging switch"; fi
if echo "$ARGS" | grep -q -- "--no-sandbox"; then fail "Chromium runs without its sandbox"; fi
echo "ok: Chromium runs with the extension, its sandbox, and no remote debugging"

# The sandbox is on: each renderer is in its own user and PID namespaces, with more
# seccomp filters than the browser (Docker's filter applies to all; Chromium adds its own).
SANDBOX=$(docker exec "$NAME" sh -c '
  ns() { readlink "/proc/$1/ns/$2"; }
  filters() { awk "/^Seccomp_filters:/{print \$2}" "/proc/$1/status"; }
  b=$(pgrep -o -x chromium); n=0
  for p in $(pgrep -x chromium); do
    tr "\0" " " < "/proc/$p/cmdline" | grep -q -- "--type=renderer" || continue
    n=$((n + 1))
    [ "$(ns "$p" user)" != "$(ns "$b" user)" ] || { echo "renderer $p shares the user namespace"; exit; }
    [ "$(ns "$p" pid)" != "$(ns "$b" pid)" ] || { echo "renderer $p shares the PID namespace"; exit; }
    [ "$(filters "$p")" -gt "$(filters "$b")" ] || { echo "renderer $p has no seccomp filter of its own"; exit; }
  done
  [ "$n" -gt 0 ] && echo "ok $n" || echo "no renderer is running"')
case "$SANDBOX" in ok*) echo "ok: sandbox on (${SANDBOX#ok } renderers in their own namespaces, with Chromium's seccomp filter)" ;; *) fail "$SANDBOX" ;; esac

[ "$(docker exec "$NAME" id -u)" != "0" ] || fail "the container runs as root"
[ "$(docker exec "$NAME" ps -o user= -p "$(docker exec "$NAME" pgrep -o -x chromium)")" = "browser" ] || fail "Chromium is not the browser user"
echo "ok: runs as the non-root browser user"

docker exec "$NAME" grep -q '"name": "Simplii to Actual importer"' /opt/simplii-extension/manifest.json || fail "unexpected extension manifest"
if docker exec "$NAME" grep -q '(dev)' /opt/simplii-extension/manifest.json; then fail "the image holds a dev build"; fi
echo "ok: the extension is the normal build"

if docker exec "$NAME" pgrep -x xmessage >/dev/null; then fail "a warning box is open on the screen: $(docker exec "$NAME" ps -o args= -C xmessage)"; fi
echo "ok: no warning box on the screen"

# From another container on the same network: noVNC answers, VNC does not.
probe() { docker run --rm --network "$NET" --entrypoint bash "$IMAGE" -c "timeout 3 bash -c '</dev/tcp/$NAME/$1'" >/dev/null 2>&1; }
probe 6080 || fail "noVNC (6080) is not reachable on the container network"
if probe 5900; then fail "VNC (5900) is reachable from outside the container"; fi
echo "ok: noVNC reachable, VNC only inside the container"

# Close must work even when Chromium hangs: freeze it first.
docker exec "$NAME" sh -c 'kill -STOP $(pgrep -o -x chromium)'
[ "$(api POST /close)" = "200 closed" ] || fail "close failed"
if docker exec "$NAME" pgrep -x chromium >/dev/null; then fail "Chromium is still running after close"; fi
for p in Xvfb x11vnc fluxbox websockify; do
  if docker exec "$NAME" pgrep -x "$p" >/dev/null; then fail "$p is still running after close"; fi
done
if probe 6080; then fail "noVNC is still reachable after close"; fi
echo "ok: close takes everything down, even a frozen Chromium"

[ "$(api POST /open)" = "200 open" ] || fail "open after close failed"
sleep 4
docker exec "$NAME" pgrep -x chromium >/dev/null || fail "Chromium did not start again on the same profile"
[ "$(api POST /close)" = "200 closed" ] || fail "second close failed"
echo "ok: opens again after close"

echo "All browser image checks passed."
