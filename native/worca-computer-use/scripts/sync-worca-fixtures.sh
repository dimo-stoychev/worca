#!/usr/bin/env bash
# Copy worca's wire-contract corpus into fixtures/worca-protocol and record the
# worca commit it came from in fixtures/worca-protocol/SOURCE.
#
# usage: scripts/sync-worca-fixtures.sh <worca-commit> [<path-to-worca-checkout>]
# The checkout defaults to $WORCA_REPO, then to the current directory's git root.
set -euo pipefail

commit="${1:-}"
if [ -z "$commit" ]; then
  echo "usage: $0 <worca-commit> [<path-to-worca-checkout>]" >&2
  exit 2
fi
repo="${2:-${WORCA_REPO:-}}"
if [ -z "$repo" ]; then
  echo "no worca checkout: pass it as the second argument or set WORCA_REPO" >&2
  exit 2
fi

here="$(cd "$(dirname "$0")/.." && pwd)"
dest="$here/fixtures/worca-protocol"
src_path="test/fixtures/computer-use/protocol"

full="$(git -C "$repo" rev-parse --verify "$commit^{commit}")"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/worca-fixtures.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT

git -C "$repo" archive "$full" "$src_path" | tar -x -C "$tmp"
rm -rf "$dest"
mkdir -p "$dest"
cp -R "$tmp/$src_path/." "$dest/"
printf '%s\n' "$full" > "$dest/SOURCE"
echo "synced $src_path @ $full -> $dest"
