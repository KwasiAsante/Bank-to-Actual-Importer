# syntax=docker/dockerfile:1
# The browser container: Debian's Chromium on a virtual screen, viewed through noVNC,
# with the companion extension built in. The owner signs in to Simplii by hand here.
# A launcher (launcher/launcher.py, #73) opens and closes the browser when the importer
# asks; while closed, only the launcher runs.
# Build from the repo root:  docker build -f docker/browser/Dockerfile -t simplii-browser .
# Spec: Deployment; Recon, Server test, Dec 17, 2026 (from spikes/server-browser/).

# ── Stage 1: build the extension (the normal build: never the dev build) ──────────────
ARG NODE_VERSION=24.14.1
FROM node:${NODE_VERSION}-trixie-slim AS extension
WORKDIR /app
COPY package.json package-lock.json ./
# Scripts off: the extension build only needs esbuild, tsx and the shared schemas.
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY extension/ extension/
COPY src/shared/ src/shared/
# Fixed at build time: the extension may only talk to Simplii and this origin.
ARG IMPORTER_ORIGIN=http://simplii-importer:3000
RUN IMPORTER_ORIGIN="$IMPORTER_ORIGIN" npm run build:extension \
 && if grep -q '(dev)' extension/dist/manifest.json; then echo "dev build in image" >&2; exit 1; fi

# ── Stage 2: the browser ──────────────────────────────────────────────────────────────
# Debian 13 (trixie), the current stable release: its Chromium gets Debian security updates.
FROM debian:trixie-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      chromium chromium-sandbox xvfb x11vnc numlockx novnc websockify fluxbox \
      fonts-liberation fonts-dejavu-core ca-certificates tini procps \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix

COPY --from=extension /app/extension/dist /opt/simplii-extension
COPY docker/browser/launcher/launcher.py /opt/launcher/launcher.py
RUN chmod 755 /opt/launcher/launcher.py && chmod -R a+rX,go-w /opt/simplii-extension

# Non-root user: Chromium keeps its sandbox, and nothing runs as root.
RUN useradd --create-home --shell /bin/bash browser \
 && mkdir -p /home/browser/profile && chown browser:browser /home/browser/profile
COPY --chown=browser:browser docker/browser/fluxbox/ /home/browser/.fluxbox/
USER browser
WORKDIR /home/browser
ENV DISPLAY=:99
# noVNC (only while the browser is open) and the launcher. Neither is published by default:
# the compose file publishes noVNC on 127.0.0.1 only, and the launcher not at all.
EXPOSE 6080 7070
# The launcher needs its key in /run/secrets/launcher_api_key (Docker secret).
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s \
  CMD ["python3", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:7070/health', timeout=4)"]
ENTRYPOINT ["/usr/bin/tini", "--", "python3", "/opt/launcher/launcher.py"]
