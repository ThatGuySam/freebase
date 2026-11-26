# syntax=docker/dockerfile:1

FROM node:20-alpine AS builder

RUN corepack enable && corepack prepare pnpm@9.15.4 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/filters/package.json ./packages/filters/package.json
COPY packages/server/package.json ./packages/server/package.json
COPY packages/test-harness/package.json ./packages/test-harness/package.json

RUN pnpm install --frozen-lockfile

COPY packages/filters ./packages/filters
COPY packages/server ./packages/server

RUN pnpm --filter @baas/filters build \
  && pnpm --filter @baas/server build \
  && CI=true pnpm prune --prod \
  && rm -rf packages/test-harness \
            packages/filters/src \
            packages/filters/tsconfig.json \
            packages/server/src \
            packages/server/tsconfig.json

FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

COPY --from=builder --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages ./packages

USER node

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT:-3000}/system/health || exit 1

CMD ["node", "packages/server/dist/cli.js"]
