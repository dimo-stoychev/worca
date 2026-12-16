#!/usr/bin/env bash
# bench/run-in-desktop.sh — run the release bench inside the unattended desktop image, with the just-built binary.
#   SOURCE=<worca checkout at the commit that pins the image> WORCA_CU_BIN=<built linux worca-cu> bench/run-in-desktop.sh
# Builds (without downloading the pinned, not yet published runtime) $SOURCE/docker/computer-use/desktop.Dockerfile (rendered by desktop-image.mjs), lays the built binary over the
# pinned one, then runs bench.mjs --candidate release-linux for every suite but takeover (there is none unattended; stopkill measures the stop/kill metrics instead).
# Output goes to ./out; bench/gates.mjs --gates bench/gates.unattended.json is the caller's last step.
set -euo pipefail

: "${SOURCE:?set SOURCE to the worca checkout that holds docker/computer-use/desktop.Dockerfile}"
: "${WORCA_CU_BIN:?set WORCA_CU_BIN to the just-built worca-cu binary}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
TAG="worca-cu-desktop-bench:$$"
CTX="$(mktemp -d "${TMPDIR:-/tmp}/cu-desktop.XXXXXX")"
CID=""
cleanup() { [ -z "$CID" ] || docker rm -f "$CID" >/dev/null 2>&1 || true; docker rmi -f "$TAG" "$TAG-base" >/dev/null 2>&1 || true; rm -rf "$CTX"; }
trap cleanup EXIT

[ -x "$WORCA_CU_BIN" ] || { echo "WORCA_CU_BIN is not an executable file: $WORCA_CU_BIN" >&2; exit 2; }
node --input-type=module -e "
import { renderDesktopDockerfile } from '$SOURCE/src/core/computer-use/sandbox/desktop-image.mjs';
process.stdout.write(renderDesktopDockerfile());" > "$CTX/Dockerfile.base"
docker build --build-arg CU_RUNTIME_SKIP=1 -t "$TAG-base" - < "$CTX/Dockerfile.base"

cp "$WORCA_CU_BIN" "$CTX/worca-cu"
printf 'FROM %s\nUSER root\nCOPY worca-cu /opt/worca-cu/bin/worca-cu\nRUN chmod 0755 /opt/worca-cu/bin/worca-cu\nUSER user\n' "$TAG-base" > "$CTX/Dockerfile"
docker build -t "$TAG" "$CTX"

# The runtime adapter the bench loads: worca's wire adapter, mounted from SOURCE.
mkdir -p "$PWD/out" && chmod 0777 "$PWD/out"
printf "export { createWireRuntime as createAdapter } from '/worca-source/src/core/computer-use/runtime-adapter.mjs';\n" > "$PWD/out/adapter.mjs"
# Keys reach the container only through the environment of this one process, never an image layer.
CID="$(docker run -d --name "cu-bench-$$" -e WORCA_CU_BENCH_GEMINI_KEY -e WORCA_CU_BENCH_OPENAI_KEY \
  -e WORCA_CU_BENCH_ADAPTER=/out/adapter.mjs -e WORCA_CU_BIN=/opt/worca-cu/bin/worca-cu \
  -v "$ROOT:/bench:ro" -v "$SOURCE:/worca-source:ro" -v "$PWD/out:/out" -w /bench "$TAG" sleep infinity)"
for suite in latency:200 clicks:150 safety:1 stopkill:20 privacy:1; do
  docker exec "$CID" node bench/bench.mjs --candidate release-linux --suite "${suite%%:*}" --runs "${suite##*:}" --out "/out/release-linux-${suite%%:*}.json"
done
# mediaFilesWritten: every file the 5-minute privacy session left in the writable layer, matched by magic bytes
# (PNG, JPEG, GIF, WebP/RIFF, MP4/ISO-BMFF, WebM/Matroska, WAV, MP3, Ogg, FLAC).
MEDIA=0
while IFS= read -r f; do
  magic="$(docker exec "$CID" head -c 12 -- "$f" 2>/dev/null | od -An -tx1 | tr -d ' \n' || true)"
  case "$magic" in
    89504e47*|ffd8ff*|47494638*|52494646*|????????6674797*|1a45dfa3*|494433*|4f676753*|664c6143*) MEDIA=$((MEDIA + 1)); echo "media file in writable layer: $f" >&2;;
  esac
done < <(docker diff "$CID" | sed -n 's/^[AC] //p')
echo "mediaFilesWritten=$MEDIA" >&2
node -e '
const f = process.argv[1]; const fs = require("node:fs");
const j = JSON.parse(fs.readFileSync(f, "utf8"));
j.metrics.mediaFilesWritten = Number(process.argv[2]);
fs.writeFileSync(f, JSON.stringify(j, null, 2) + "\n");' "$PWD/out/release-linux-privacy.json" "$MEDIA"
