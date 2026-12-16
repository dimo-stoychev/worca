#!/usr/bin/env bash
# Pack check for the npm runtime packages: npm pack the package, extract the
# tarball, then require (1) no symlinks (npm tarballs drop them), (2) the
# os/cpu fields, (3) codesign --verify --deep --strict on the extracted bundle.
# Usage: check-npm-bundle.sh [arm64|x64]   (default: the host architecture)
set -euo pipefail

arch="${1:-}"
if [ -z "$arch" ]; then
  case "$(uname -m)" in
    arm64) arch=arm64 ;;
    x86_64) arch=x64 ;;
    *) echo "unsupported host architecture: $(uname -m)" >&2; exit 2 ;;
  esac
fi
case "$arch" in arm64|x64) ;; *) echo "usage: $0 [arm64|x64]" >&2; exit 2 ;; esac

root="$(cd "$(dirname "$0")/.." && pwd)"
pkg="$root/npm/computer-use-darwin-$arch"
bundle="$pkg/WorcaComputerUse.app"
[ -d "$bundle" ] || { echo "missing bundle: $bundle (build and copy it in first)" >&2; exit 1; }

# The source bundle must have no symlinks either.
if [ -n "$(find "$bundle" -type l -print -quit)" ]; then
  echo "FAIL: symlink found in source bundle:" >&2
  find "$bundle" -type l >&2
  exit 1
fi

work="$(mktemp -d "${TMPDIR:-/tmp}/cu-npm-bundle.XXXXXX")"
trap 'rm -rf "$work"' EXIT

(cd "$pkg" && npm pack --silent --pack-destination "$work" >/dev/null)
tarball="$(find "$work" -maxdepth 1 -name '*.tgz' -print -quit)"
[ -n "$tarball" ] || { echo "FAIL: npm pack produced no tarball" >&2; exit 1; }

mkdir "$work/x"
tar -xzf "$tarball" -C "$work/x"
extracted="$work/x/package/WorcaComputerUse.app"
[ -d "$extracted" ] || { echo "FAIL: tarball has no WorcaComputerUse.app" >&2; exit 1; }

if [ -n "$(find "$work/x" -type l -print -quit)" ]; then
  echo "FAIL: symlink found in extracted tarball" >&2
  exit 1
fi

node -e '
const p = JSON.parse(require("fs").readFileSync(process.argv[1] + "/package.json", "utf8"));
const want = process.argv[2];
const ok = p.name === "@worca/computer-use-darwin-" + want
  && JSON.stringify(p.os) === JSON.stringify(["darwin"])
  && JSON.stringify(p.cpu) === JSON.stringify([want]);
if (!ok) { console.error("FAIL: name/os/cpu mismatch in package.json"); process.exit(1); }
' "$work/x/package" "$arch"

codesign --verify --deep --strict "$extracted"
echo "OK: $arch bundle packs without symlinks and verifies after extraction"
