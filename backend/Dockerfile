# syntax=docker/dockerfile:1.7
#
# Scalivo API. Build from the REPOSITORY ROOT (it needs the pnpm workspace):
#
#   docker build -f backend/Dockerfile -t scalivo-backend .
#
# Multi-arch: nothing here is architecture-specific. sharp's prebuilt libvips
# arrives as an optional dependency for the platform being built, so a
# `--platform linux/arm64` build (Oracle Ampere) and an amd64 build each get the
# right binary. Debian slim (glibc) rather than Alpine for the same reason: the
# glibc prebuilds are the ones sharp tests most.

ARG NODE_VERSION=22
ARG PNPM_VERSION=11.24.0

# ── base: node + pnpm ─────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS base
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN npm install -g pnpm@${PNPM_VERSION} && npm cache clean --force
WORKDIR /app

# ── build: full install, compile shared + backend ────────────────────────────
FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY web/package.json web/
COPY admin/package.json admin/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @scalivo/backend...
COPY shared/ shared/
COPY backend/ backend/
RUN pnpm --filter @scalivo/shared build && pnpm --filter @scalivo/backend build

# ── deps: production dependencies only ───────────────────────────────────────
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY web/package.json web/
COPY admin/package.json admin/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter @scalivo/backend...

# ── runtime ───────────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=deps --chown=node:node /app/backend/node_modules ./backend/node_modules
COPY --from=deps --chown=node:node /app/shared/package.json ./shared/package.json
COPY --from=build --chown=node:node /app/shared/dist ./shared/dist
COPY --from=build --chown=node:node /app/backend/package.json ./backend/package.json
COPY --from=build --chown=node:node /app/backend/dist ./backend/dist

USER node
WORKDIR /app/backend
EXPOSE 3000

# Any HTTP answer means the process is up. /health itself answers 503 while a
# dependency (e.g. OpenWA) is down, and that must not restart the API too.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(()=>process.exit(0),()=>process.exit(1))"]

# Scripts ship compiled too, e.g.:
#   docker compose exec backend node dist/scripts/create-admin.js you@example.com "Your Name"
CMD ["node", "dist/index.js"]
