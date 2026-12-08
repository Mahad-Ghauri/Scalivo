# syntax=docker/dockerfile:1.7
#
# Scalivo admin panel (Next.js, internal). Build from the REPOSITORY ROOT:
#
#   docker build -f admin/Dockerfile -t scalivo-admin .
#
# No build arguments: the only setting, SCALIVO_API_URL, is read on the server
# at runtime (lib/config.ts), so one image serves any domain.

ARG NODE_VERSION=22
ARG PNPM_VERSION=11.24.0

FROM node:${NODE_VERSION}-bookworm-slim AS base
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@${PNPM_VERSION} && npm cache clean --force
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY web/package.json web/
COPY admin/package.json admin/

# ── build ─────────────────────────────────────────────────────────────────────
FROM base AS build
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @scalivo/admin...
COPY shared/ shared/
COPY admin/ admin/
RUN pnpm --filter @scalivo/shared build \
 && pnpm --filter @scalivo/admin build \
 && rm -rf admin/.next/cache

# ── production dependencies ───────────────────────────────────────────────────
FROM base AS deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter @scalivo/admin...

# ── runtime ───────────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3004
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=deps --chown=node:node /app/admin/node_modules ./admin/node_modules
COPY --from=build --chown=node:node /app/shared/package.json ./shared/package.json
COPY --from=build --chown=node:node /app/shared/dist ./shared/dist
COPY --from=build --chown=node:node /app/admin/package.json /app/admin/next.config.mjs ./admin/
COPY --from=build --chown=node:node /app/admin/.next ./admin/.next

USER node
WORKDIR /app/admin
EXPOSE 3004
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3004/').then(()=>process.exit(0),()=>process.exit(1))"]
CMD ["node_modules/.bin/next", "start", "-p", "3004"]
