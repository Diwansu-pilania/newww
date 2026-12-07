#!/usr/bin/env bash
# Runs npm using the Node.js bundled in the project venv (nodejs-wheel-binaries) when no system Node exists.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NODE_DIR="$ROOT/.venv/Lib/site-packages/nodejs_wheel"
[ -d "$NODE_DIR" ] || NODE_DIR="$ROOT/.venv/lib/python3*/site-packages/nodejs_wheel"
export PATH="$NODE_DIR:$PATH"
exec node "$NODE_DIR/lib/node_modules/npm/bin/npm-cli.js" "$@"
