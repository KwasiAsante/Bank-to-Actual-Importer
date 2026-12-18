# syntax=docker/dockerfile:1
# The importer: the Node.js service that imports into Actual (the Control API arrives in P1.7).
# Build from the repo root:  docker build -f docker/importer/Dockerfile -t simplii-importer .
# Secrets come from files in /run/secrets (Docker secrets), never from the image.

ARG NODE_VERSION=24.14.1

# ── Stage 1: compile TypeScript ───────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Install scripts off: compiling TypeScript doesn't need the native modules built.
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json ./
COPY src/ src/
# Tests are compiled with the rest (tsconfig includes them); they don't ship.
RUN npx tsc && find dist -name '*.test.*' -delete

# ── Stage 2: production dependencies only ─────────────────────────────────────────────
FROM node:${NODE_VERSION}-trixie-slim AS deps
# better-sqlite3 (used by @actual-app/api) may have no prebuilt binary for this Node
# version and then compiles: the tools stay in this stage, out of the runtime image.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# ── Stage 3: runtime ──────────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-trixie-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    CONFIG_PATH=/app/config.yml \
    STATE_DIR=/app/state \
    ACTUAL_DATA_DIR=/app/actual-data
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# Writable folders for the run history and Actual's cache; volumes mount over them.
RUN mkdir -p /app/state /app/actual-data && chown node:node /app/state /app/actual-data
# The node user (uid 1000) from the base image: nothing runs as root.
USER node
EXPOSE 3000
ENTRYPOINT ["node", "dist/index.js"]
CMD ["serve"]
