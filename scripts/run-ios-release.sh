#!/usr/bin/env bash
set -euo pipefail

tauri_app_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
device="${1:-}"
development_team="${APPLE_DEVELOPMENT_TEAM:-}"
archive_app="$tauri_app_dir/src-tauri/gen/apple/build/openparrotai-tauri_iOS.xcarchive/Products/Applications/OpenParrotAI.app"
bundle_identifier="ai.openparrot.mobile"

if [[ -z "$device" ]]; then
  echo "Usage: npm run ios:device:release -- <device-name-or-udid>" >&2
  echo "Connected devices:" >&2
  xcrun devicectl list devices >&2 || true
  exit 2
fi

if [[ ! "$development_team" =~ ^[A-Z0-9]{10}$ ]]; then
  echo "APPLE_DEVELOPMENT_TEAM must be the 10-character Apple Team ID, not the team name." >&2
  echo "Example: APPLE_DEVELOPMENT_TEAM=ABCDE12345 npm run ios:device:release -- \"$device\"" >&2
  exit 2
fi

command -v xcrun >/dev/null

cd "$tauri_app_dir"
bash scripts/run-tauri-ios.sh build --target aarch64 --archive-only

if [[ ! -d "$archive_app" ]]; then
  echo "The signed application was not found at: $archive_app" >&2
  exit 1
fi

xcrun devicectl device install app \
  --device "$device" \
  "$archive_app" \
  --timeout 120

xcrun devicectl device process launch \
  --device "$device" \
  --terminate-existing \
  "$bundle_identifier" \
  --timeout 60
