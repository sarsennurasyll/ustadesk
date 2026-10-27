ARG NODE_IMAGE=node:24.22.1-bookworm-slim@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205
ARG CADDY_IMAGE=caddy:2.11.7-alpine@sha256:eb4d35b7452d1ab6171fbdbe8d9275b2301dad6dad92115d91e19fb9b24d510f
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/customer-web/package.json apps/customer-web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci --omit=dev --workspace=apps/customer-web --workspace=packages/shared --include-workspace-root=false --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/customer-web apps/customer-web
RUN npm run build --workspace=apps/customer-web

FROM ${CADDY_IMAGE}
# Static server listens on8080: remove inherited low-port file capability so
# the binary can execute with cap_drop ALL and no-new-privileges.
RUN setcap -r /usr/bin/caddy
COPY infrastructure/production/web.caddy /etc/caddy/Caddyfile
COPY --from=build /app/apps/customer-web/dist /srv
USER 1000:1000
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --retries=12 CMD wget -q -T 2 -O /dev/null http://127.0.0.1:8080/
