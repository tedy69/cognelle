# syntax=docker/dockerfile:1.7
ARG NODE_IMAGE=node:22.23.4-bookworm-slim@sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d
FROM ${NODE_IMAGE} AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
RUN corepack enable && corepack prepare pnpm@12.3.4 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,target=/root/.cache/pnpm --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile

FROM deps AS build
COPY next.config.ts postcss.config.mjs tsconfig.json ./
COPY src ./src
COPY public ./public
ARG NEXT_PUBLIC_APP_NAME=Cognelle
ARG NEXT_PUBLIC_APP_URL=https://cognelle.tedyfazrin.com
ARG NEXT_PUBLIC_COGNELLE_SITE_ORIGIN
ENV NEXT_PUBLIC_APP_NAME=${NEXT_PUBLIC_APP_NAME} NEXT_PUBLIC_APP_URL=${NEXT_PUBLIC_APP_URL} NEXT_PUBLIC_COGNELLE_SITE_ORIGIN=${NEXT_PUBLIC_COGNELLE_SITE_ORIGIN}
RUN pnpm build

FROM deps AS production-deps
RUN --mount=type=cache,target=/root/.cache/pnpm --mount=type=cache,target=/root/.local/share/pnpm/store pnpm prune --prod

FROM base AS web
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
RUN install -d -m 0750 -o node -g node /data/uploads
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]

FROM base AS operations
ENV NODE_ENV=production
RUN install -d -m 0750 -o node -g node /data/uploads
COPY --from=production-deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json tsconfig.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node scripts/migrate.ts scripts/provision.ts scripts/rotate-provider-credentials.ts ./scripts/
COPY --chown=node:node drizzle ./drizzle
USER node
CMD ["node", "--import", "tsx", "src/worker/index.ts"]
