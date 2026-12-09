# Multi-stage Dockerfile for @shicha/gateway (Realtime WS + Enterprise REST API)
FROM node:22-alpine AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@12.21.0 --activate

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY services/worker/package.json services/worker/
COPY services/gateway/package.json services/gateway/

RUN pnpm install --filter @shicha/gateway... --frozen-lockfile=false

COPY packages/shared packages/shared
COPY services/worker services/worker
COPY services/gateway services/gateway

RUN pnpm --filter @shicha/shared build \
  && pnpm --filter @shicha/worker build \
  && pnpm --filter @shicha/gateway build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV GATEWAY_HOST=0.0.0.0
ENV GATEWAY_PORT=4000

COPY --from=builder /app ./

EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:4000/health || exit 1

CMD ["node", "services/gateway/dist/bin.js"]
