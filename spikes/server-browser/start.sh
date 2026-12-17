#!/bin/sh
# Virtual screen -> window manager -> VNC (container-local) -> noVNC web page -> Chromium.
set -eu

SIGN_ON="https://online.simplii.com/ebm-resources/public/simplii/online-banking/client/index.html#/auth/signon"
PROFILE="/home/browser/profile"

Xvfb :99 -screen 0 1366x900x24 -nolisten tcp &
sleep 1
fluxbox >/dev/null 2>&1 &

# VNC listens only inside the container; noVNC (websockify) is the only exposed port.
x11vnc -display :99 -localhost -forever -shared -nopw -quiet -rfbport 5900 &
websockify --web /usr/share/novnc 6080 localhost:5900 >/dev/null 2>&1 &

# NumLock on by default. Run it once the screen and window manager are up;
# run earlier, the setting does not stick. A failure here must not stop the container.
(sleep 3; numlockx on || true) &

echo "Chromium version: $(chromium --version)"
echo "Open http://127.0.0.1:6081/vnc.html on the host (port set in compose.yml) and click Connect."

# Plain Chromium: no remote-debugging switch. Only the proof extension is loaded.
# --no-first-run only skips the welcome page.
exec chromium \
  --user-data-dir="$PROFILE" \
  --no-first-run \
  --load-extension=/ext \
  --start-maximized \
  "$SIGN_ON"
