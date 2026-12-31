#!/usr/bin/env bash
# Builds the server and client into dist/. Run with: pnpm build
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf dist
mkdir -p dist/public/img
pnpm exec tailwindcss -i app/client/styles.css -o dist/public/app.css --minify
# Preline's plugins are marked as free of side effects, so the bundler would drop the menu.
bun build app/client/main.tsx --outdir dist/public --production --ignore-dce-annotations
bun build app/server/index.ts --target bun --outfile dist/server.js
cp app/client/index.html dist/public/
cp docs/mockups/img/*.jpg dist/public/img/
