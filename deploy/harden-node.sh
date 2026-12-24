#!/bin/sh
set -eu

# Corepack provides pnpm. Drop npm and its bundled tar from all Node images.
apk upgrade --no-cache
rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
! command -v npm
