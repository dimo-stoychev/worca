#!/usr/bin/env bash
# Fails when `test-hooks` symbols are in the release binary.
# Usage: scripts/check-release-symbols.sh [path-to-release-binary]
set -euo pipefail

bin="${1:-target/release/worca-cu}"
if [ ! -f "$bin" ]; then
  echo "check-release-symbols: no binary at $bin" >&2
  exit 2
fi
if strings -a "$bin" | grep -Eq 'ScriptedProvider|cu_providers::scripted|test-hooks'; then
  echo "check-release-symbols: test-hooks symbols found in $bin" >&2
  exit 1
fi
echo "check-release-symbols: ok"
