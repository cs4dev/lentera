# Two images from one build: docker compose up -d --build
FROM node:24-slim AS build
COPY --from=oven/bun:1.3.11-slim /usr/local/bin/bun /usr/local/bin/bun
RUN npm install -g pnpm@9.15.0
WORKDIR /src
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

# The server is one bundled file, so it needs no node_modules.
FROM oven/bun:1.3.11-alpine AS api
WORKDIR /srv
COPY --from=build /src/dist/server.js ./
USER bun
CMD ["bun", "server.js"]

FROM caddy:2-alpine AS web
# The packaged binary may bind low ports, which stops it from starting without capabilities. We use 8080.
RUN setcap -r /usr/bin/caddy
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/dist/public /srv
USER nobody
ENV XDG_DATA_HOME=/tmp XDG_CONFIG_HOME=/tmp
