#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

NODE_BIN="${NODE:-node}"

echo "== node =="
"$NODE_BIN" --version

echo "== acceptance =="
"$NODE_BIN" --expose-gc --experimental-strip-types task-verify/acceptance.mjs

echo "== memory =="
"$NODE_BIN" --expose-gc --experimental-strip-types task-verify/memory-bench.mjs --strict

echo "== performance =="
"$NODE_BIN" --expose-gc --experimental-strip-types task-verify/bench.mjs --strict

echo "== mocha =="
npx mocha 'test/**/*.test.ts' --reporter dot

echo "== lint =="
npx eslint src test

echo "== types =="
npx tsc --noEmit -p tsconfig.json

echo "TASK VERIFY CHECKS OK"
