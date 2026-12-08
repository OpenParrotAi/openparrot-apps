#!/usr/bin/env bash
set -euo pipefail

tauri_app_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
icons_dir="$tauri_app_dir/src-tauri/icons"
apple_catalog="$tauri_app_dir/src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset"
android_resources="$tauri_app_dir/src-tauri/gen/android/app/src/main/res"
brand_icon="$icons_dir/icon-source.png"

command -v xcrun >/dev/null
command -v sips >/dev/null

if [[ ! -f "$brand_icon" ]]; then
  echo "The canonical OpenParrot app icon was not found at: $brand_icon" >&2
  exit 1
fi

cd "$tauri_app_dir"
# The checked-in 1024 px source is the single authority for every platform.
npm run tauri -- icon src-tauri/icon-manifest.json

# Tauri 2.11 emits opaque-looking iOS PNGs with an alpha channel. Apple app
# icons must be RGB, so force PNG color type 2 after generation.
for ios_icon in "$icons_dir"/ios/*.png; do
  rgb_icon="${ios_icon}.rgb"
  pngcrush_log="${rgb_icon}.log"
  if ! xcrun pngcrush -q -c 2 "$ios_icon" "$rgb_icon" 2>"$pngcrush_log"; then
    cat "$pngcrush_log" >&2
    exit 1
  fi
  rm "$pngcrush_log"
  mv "$rgb_icon" "$ios_icon"
done

# Tauri 2.11 currently writes these two hdpi legacy icons at 49 px. Android's
# hdpi launcher size is 72 px; resample from the equivalent xhdpi assets.
sips -z 72 72 "$icons_dir/android/mipmap-xhdpi/ic_launcher.png" \
  --out "$icons_dir/android/mipmap-hdpi/ic_launcher.png" >/dev/null
sips -z 72 72 "$icons_dir/android/mipmap-xhdpi/ic_launcher_round.png" \
  --out "$icons_dir/android/mipmap-hdpi/ic_launcher_round.png" >/dev/null

cp "$icons_dir"/ios/*.png "$apple_catalog/"
cp -R "$icons_dir/android/." "$android_resources/"
