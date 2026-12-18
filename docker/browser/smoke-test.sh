#!/bin/sh
# Checks a built browser image (CI and by hand):  sh docker/browser/smoke-test.sh simplii-browser
# Starts it, then checks: Chromium runs as non-root with the extension and no remote
# debugging, the built-in extension is not a dev build, noVNC answers on the network,
# and VNC does not.
set -eu

IMAGE="${1:-simplii-browser}"
NET="simplii-smoke-$$"
NAME="simplii-browser-smoke-$$"

cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; docker logs "$NAME" 2>&1 | tail -n 30 >&2 || true; exit 1; }

docker network create "$NET" >/dev/null
# seccomp=unconfined until the narrow profile (#72); the sandbox stays on either way.
docker run -d --name "$NAME" --network "$NET" --shm-size 1g --security-opt seccomp=unconfined "$IMAGE" >/dev/null

# Wait for Chromium (up to 30 s).
i=0
until docker exec "$NAME" pgrep -x chromium >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -le 30 ] || fail "Chromium did not start"; sleep 1
done
sleep 3
docker exec "$NAME" pgrep -x chromium >/dev/null || fail "Chromium exited after starting"

ARGS=$(docker exec "$NAME" sh -c 'for p in $(pgrep -x chromium); do tr "\0" " " < /proc/$p/cmdline; echo; done')
echo "$ARGS" | grep -q -- "--load-extension=/opt/simplii-extension" || fail "Chromium is not loading the extension"
if echo "$ARGS" | grep -q -- "remote-debugging"; then fail "Chromium has a remote-debugging switch"; fi
if echo "$ARGS" | grep -q -- "--no-sandbox"; then fail "Chromium runs without its sandbox"; fi
echo "ok: Chromium runs with the extension, its sandbox, and no remote debugging"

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

echo "All browser image checks passed."
