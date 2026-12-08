# syntax=docker/dockerfile:1.7
#
# Scalivo marketplace + owner dashboard (Next.js). Build from the REPOSITORY ROOT:
#
#   docker build -f web/Dockerfile \
#     --build-arg NEXT_PUBLIC_API_BASE=https://api.scalivo.example \
#     --build-arg NEXT_PUBLIC_SITE_URL=https://scalivo.example \
#     -t scalivo-web .
#
# NEXT_PUBLIC_* values are inlined into the browser bundle at BUILD time, so
# they are build arguments, not runtime env: changing the domain means a rebuild.
# Runs `next start` on a production-only install rather than standalone output,
# so next.config.mjs needs no deployment-specific settings.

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
ARG NEXT_PUBLIC_API_BASE=https://api.scalivo.example
ARG NEXT_PUBLIC_SITE_URL=https://scalivo.example
ARG MARKETPLACE_SOURCE=http
ENV NEXT_PUBLIC_API_BASE=${NEXT_PUBLIC_API_BASE} \
    NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL} \
    MARKETPLACE_SOURCE=${MARKETPLACE_SOURCE}
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @scalivo/web...
COPY shared/ shared/
COPY web/ web/
RUN pnpm --filter @scalivo/shared build \
 && pnpm --filter @scalivo/web build \
 && rm -rf web/.next/cache

# ── production dependencies ───────────────────────────────────────────────────
FROM base AS deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter @scalivo/web...

# ── runtime ───────────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3001
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=deps --chown=node:node /app/web/node_modules ./web/node_modules
COPY --from=build --chown=node:node /app/shared/package.json ./shared/package.json
COPY --from=build --chown=node:node /app/shared/dist ./shared/dist
COPY --from=build --chown=node:node /app/web/package.json /app/web/next.config.mjs ./web/
COPY --from=build --chown=node:node /app/web/public ./web/public
COPY --from=build --chown=node:node /app/web/.next ./web/.next

USER node
WORKDIR /app/web
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3001/').then(()=>process.exit(0),()=>process.exit(1))"]
CMD ["node_modules/.bin/next", "start", "-p", "3001"]
