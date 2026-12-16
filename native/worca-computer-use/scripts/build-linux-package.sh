#!/usr/bin/env bash
# Builds worca-cu for Linux in a debian:bookworm container (glibc 2.36, so it runs on the
# sandbox image and anything newer) and places it in npm/computer-use-linux-<arch>/bin/.
# Usage: scripts/build-linux-package.sh [x64|arm64]   (default: the host architecture)
set -euo pipefail

cd "$(dirname "$0")/.."
arch="${1:-}"
if [ -z "$arch" ]; then
  case "$(uname -m)" in
    x86_64|amd64) arch=x64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) echo "unsupported host architecture: $(uname -m)" >&2; exit 1 ;;
  esac
fi
case "$arch" in
  x64) platform=linux/amd64 ;;
  arm64) platform=linux/arm64 ;;
  *) echo "architecture must be x64 or arm64" >&2; exit 1 ;;
esac

pkg="npm/computer-use-linux-$arch"
version="$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)"
pkg_version="$(sed -n 's/.*"version": "\(.*\)".*/\1/p' "$pkg/package.json")"
if [ "$version" != "$pkg_version" ]; then
  echo "$pkg is $pkg_version but the workspace is $version" >&2
  exit 1
fi

mkdir -p "$pkg/bin"
docker run --rm --platform "$platform" -v "$PWD":/src -w /src debian:bookworm bash -euc '
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends ca-certificates curl build-essential pkg-config >/dev/null
  curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal >/dev/null
  . "$HOME/.cargo/env"
  CARGO_TARGET_DIR=/tmp/target cargo build --release -p worca-cu
  install -m 0755 /tmp/target/release/worca-cu "/src/'"$pkg"'/bin/worca-cu"
'

# glibc 2.36 is the ceiling: refuse a binary that needs a newer symbol version.
max="$(objdump -T "$pkg/bin/worca-cu" 2>/dev/null | grep -o 'GLIBC_[0-9.]*' | sed 's/GLIBC_//' | sort -V | tail -1 || true)"
if [ -n "$max" ] && [ "$(printf '%s\n2.36\n' "$max" | sort -V | tail -1)" != "2.36" ]; then
  echo "worca-cu needs GLIBC_$max, newer than 2.36" >&2
  exit 1
fi
echo "built $pkg/bin/worca-cu (glibc <= ${max:-unknown})"
