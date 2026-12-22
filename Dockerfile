# Two images: `server` (API, worker, migrations and seed) and `web`.
FROM node:24.15.0-bookworm-slim AS base
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@12.30.1
WORKDIR /app

FROM base AS manifests
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/

FROM manifests AS server-deps
RUN pnpm install --frozen-lockfile --prod --filter "@kvartplata/api..." --filter "@kvartplata/worker..."

# The workspace layout is kept: Node strips types only outside node_modules, and the packages
# are reached through links to /app/packages.
FROM node:24.15.0-bookworm-slim AS server
ENV NODE_ENV=production
WORKDIR /app
COPY --from=server-deps /app ./
COPY tsconfig.base.json ./
COPY packages/contracts packages/contracts
COPY packages/db packages/db
COPY packages/domain packages/domain
COPY apps/api apps/api
COPY apps/worker apps/worker
# Placed inside a package, so that its import of @kvartplata/db resolves.
COPY infra/migrate-and-seed.ts apps/worker/
USER node

FROM manifests AS web-build
RUN pnpm install --frozen-lockfile --filter "@kvartplata/web..."
COPY tsconfig.base.json ./
COPY packages/contracts packages/contracts
COPY apps/web apps/web
# Built into the output: every copy of the web must accept the actions of another.
ARG NEXT_SERVER_ACTIONS_ENCRYPTION_KEY
ENV NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=$NEXT_SERVER_ACTIONS_ENCRYPTION_KEY
# Run directly: `pnpm run` would first try to install the whole workspace.
WORKDIR /app/apps/web
RUN node_modules/.bin/next build

FROM node:24.15.0-bookworm-slim AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=web-build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=web-build --chown=node:node /app/apps/web/.next/static apps/web/.next/static
USER node
CMD ["node", "apps/web/server.js"]
