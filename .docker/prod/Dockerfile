# Production image: the server, which also serves the built web app.
# docker build -f .docker/prod/Dockerfile -t wirecore/wirestock .

# ---------- Build Stage ----------
# Runs on the build machine's own platform, also when the image is built for
# another one: its output (dist/ of web and server) is plain JavaScript.
FROM --platform=$BUILDPLATFORM node:26-bookworm-slim AS builder

WORKDIR /app

# Dependencies first, so the layer is reused while the manifests are unchanged.
# The mobile app is not part of the image and stays out.
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/prisma.config.ts ./apps/server/
# `postinstall` of the server runs `prisma generate`, which needs the schema.
COPY apps/server/prisma/ ./apps/server/prisma
COPY apps/web/package.json ./apps/web/
COPY packages/api-types/package.json ./packages/api-types/
COPY packages/client/package.json ./packages/client/
RUN npm ci

COPY . .
RUN npm run build -w @wirestock/server -w @wirestock/web

# ---------- Production Stage ----------
FROM node:26-bookworm-slim

ARG VERSION=0.0.0-dev
ARG REVISION=unknown
LABEL org.opencontainers.image.title="WireStock" \
      org.opencontainers.image.description="Open-source inventory management for homes and businesses" \
      org.opencontainers.image.version=$VERSION \
      org.opencontainers.image.revision=$REVISION \
      org.opencontainers.image.source="https://github.com/WireCore/WireStock" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.vendor="WireCore GmbH"

# Prisma's schema engine (migrate deploy) needs openssl.
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production \
    WEB_DIST=/app/web \
    PORT=8090 \
    CHECKPOINT_DISABLE=1 \
    NPM_CONFIG_UPDATE_NOTIFIER=false

# Only the server's production dependencies, installed on the target platform
# (sharp's prebuilt binary for this arch); without install scripts, because the
# Prisma client is already compiled into dist/. Prisma itself is among them so
# that `prisma migrate deploy` runs from here (config and migrations).
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/prisma.config.ts ./apps/server/
COPY apps/server/prisma/ ./apps/server/prisma
RUN npm ci --omit=dev --ignore-scripts -w @wirestock/server && npm cache clean --force
# Fetch Prisma's schema engine while still root: as `node` it could not write
# into node_modules on the first migration.
RUN cd apps/server && npx prisma version >/dev/null

COPY --from=builder /app/apps/server/dist ./apps/server/dist
COPY --from=builder /app/apps/web/dist ./web
COPY .docker/prod/docker-entrypoint.sh .docker/prod/garage-init.mjs ./

USER node
EXPOSE 8090

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

ENTRYPOINT ["/app/docker-entrypoint.sh"]
