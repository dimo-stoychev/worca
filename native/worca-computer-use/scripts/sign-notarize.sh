#!/usr/bin/env bash
# Build dist/Worca Computer Use.app from the release binary, sign it with the
# Developer ID identity and notarize it. Reads APPLE_DEVELOPER_ID (signing
# identity) and APPLE_NOTARY_PROFILE (a notarytool keychain profile).
set -euo pipefail
cd "$(dirname "$0")/.."

: "${APPLE_DEVELOPER_ID:?APPLE_DEVELOPER_ID is not set}"
: "${APPLE_NOTARY_PROFILE:?APPLE_NOTARY_PROFILE is not set}"

APP="dist/Worca Computer Use.app"
rm -rf dist
mkdir -p "$APP/Contents/MacOS"
cp app/Info.plist "$APP/Contents/Info.plist"
cp target/release/worca-cu "$APP/Contents/MacOS/worca-cu"

codesign --force --options runtime --timestamp \
  --entitlements app/entitlements.plist \
  --sign "$APPLE_DEVELOPER_ID" "$APP"
codesign --verify --strict --verbose=2 "$APP"

ditto -c -k --keepParent "$APP" dist/worca-computer-use.zip
xcrun notarytool submit dist/worca-computer-use.zip --keychain-profile "$APPLE_NOTARY_PROFILE" --wait
xcrun stapler staple "$APP"
ditto -c -k --keepParent "$APP" dist/worca-computer-use.zip
