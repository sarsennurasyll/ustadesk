# Build from repository root. No runtime ENV, logs or private archives in context.
ARG NODE_IMAGE=node:24.22.1-bookworm-slim@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205
FROM ${NODE_IMAGE} AS dependencies
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY services/api/package.json services/api/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY services/api/prisma services/api/prisma
RUN npm ci --workspace=services/api --workspace=packages/shared --include-workspace-root=false --no-audit --no-fund \
 && node node_modules/prisma/build/index.js generate --schema=services/api/prisma/schema.prisma

FROM dependencies AS migrate
USER node
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy", "--schema=services/api/prisma/schema.prisma"]

FROM dependencies AS production-dependencies
RUN npm ci --omit=dev --omit=peer --workspace=services/api --workspace=packages/shared --include-workspace-root=false --no-audit --no-fund
# The generator is build-only; retain the matching generated native client.
COPY --from=dependencies /app/node_modules/.prisma ./node_modules/.prisma
# npm retains Prisma's mixed devOptional edge even with dev/peer omitted.
# Exclude only this build-time tool from the new runtime dependency tree.
# The generated client/query engine and all original lockfile bytes remain.
RUN rm -rf node_modules/prisma node_modules/.bin/prisma

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY services/api/package.json services/api/package.json
COPY services/api/prisma services/api/prisma
COPY services/api/src services/api/src
COPY packages/shared packages/shared
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=4s --start-period=20s --retries=12 CMD node -e "fetch('http://127.0.0.1:3000/health',{signal:AbortSignal.timeout(2500)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "services/api/src/server.js"]
