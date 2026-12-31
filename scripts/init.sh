#!/usr/bin/env bash
# One-time and start-of-session set-up: dependencies, .env, database.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] || cp .env.example .env
pnpm install --frozen-lockfile
docker compose up -d --wait db
echo "Ready. Next: pnpm build, then pnpm start"
