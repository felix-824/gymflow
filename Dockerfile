# Keep the builder, native dependencies and runtime on the same Node/glibc base.
FROM node:22.13.0-bookworm-slim AS base
WORKDIR /app
RUN test "$(node --version)" = "v22.13.0" \
    && test "$(npm --version)" = "10.9.2"

FROM base AS build
COPY package.json package-lock.json ./
# Skip only the test MongoDB download; retain other dependency install scripts.
RUN MONGOMS_DISABLE_POSTINSTALL=1 npm ci --include=dev --include=optional --no-audit --no-fund
COPY nest-cli.json tsconfig.json tsconfig.build.json ./
COPY apps ./apps
RUN npm run build -- gymflow-api \
    && npm run build -- gymflow-batch \
    && test -s dist/apps/gymflow-api/main.js \
    && test -s dist/apps/gymflow-batch/main.js

FROM base AS production-dependencies
ENV NODE_ENV=production
COPY package.json package-lock.json ./
# Keep optional Linux sharp/libvips packages and verify their native loader.
RUN MONGOMS_DISABLE_POSTINSTALL=1 npm ci --omit=dev --include=optional --no-audit --no-fund \
    && node -e "require('sharp')"

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=production-dependencies --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
USER node
STOPSIGNAL SIGTERM
# Compose can override this with node dist/apps/gymflow-batch/main.js.
CMD ["node", "dist/apps/gymflow-api/main.js"]
