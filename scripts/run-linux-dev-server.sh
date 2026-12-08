#!/usr/bin/env bash
set -euo pipefail

tauri_app_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
data_home="${XDG_DATA_HOME:-${HOME:?}/.local/share}"
applications_dir="$data_home/applications"
desktop_file="$applications_dir/openparrotai-tauri.desktop"
desktop_marker="# Managed by OpenParrotAI's Linux development server."
icon_path="$tauri_app_dir/src-tauri/icons/icon.png"
binary_path="$tauri_app_dir/src-tauri/target/debug/openparrotai-tauri"
owns_desktop_file=false
server_pid=""

mkdir -p "$applications_dir"

if [[ ! -e "$desktop_file" ]] || grep -Fqx "$desktop_marker" "$desktop_file"; then
  escaped_binary_path="${binary_path//\\/\\\\}"
  escaped_binary_path="${escaped_binary_path//\"/\\\"}"
  temporary_desktop_file="$(mktemp "$applications_dir/.openparrotai-tauri.desktop.XXXXXX")"

  {
    printf '%s\n' "$desktop_marker"
    printf '%s\n' '[Desktop Entry]'
    printf '%s\n' 'Type=Application'
    printf '%s\n' 'Name=OpenParrotAI Desktop'
    printf '%s\n' 'Comment=OpenParrotAI user workspace'
    printf 'Exec="%s"\n' "$escaped_binary_path"
    printf 'Icon=%s\n' "$icon_path"
    printf '%s\n' 'StartupWMClass=openparrotai-tauri'
    printf '%s\n' 'Terminal=false'
    printf '%s\n' 'Categories=Office;'
    printf '%s\n' 'NoDisplay=true'
  } >"$temporary_desktop_file"

  chmod 0644 "$temporary_desktop_file"
  mv "$temporary_desktop_file" "$desktop_file"
  owns_desktop_file=true
else
  echo "Using the existing desktop entry at: $desktop_file" >&2
fi

cleanup() {
  if [[ "$owns_desktop_file" == true ]] && [[ -f "$desktop_file" ]] \
    && grep -Fqx "$desktop_marker" "$desktop_file"; then
    rm -f -- "$desktop_file"
  fi
}

terminate() {
  trap - HUP INT TERM
  if [[ -n "$server_pid" ]] && kill -0 "$server_pid" 2>/dev/null; then
    kill -TERM "$server_pid"
    wait "$server_pid" || true
  fi
  exit 0
}

trap cleanup EXIT
trap terminate HUP INT TERM

cd "$tauri_app_dir"
if (( $# )); then
  npm run dev -- "$@" &
else
  npm run dev &
fi
server_pid="$!"
wait "$server_pid"
