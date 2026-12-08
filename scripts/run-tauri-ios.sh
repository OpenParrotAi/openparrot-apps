#!/usr/bin/env bash
set -euo pipefail

tauri_app_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
rust_toolchain="${OPENPARROT_RUST_TOOLCHAIN:-1.90.0}"
rustup_bin_dir="${CARGO_HOME:-${HOME:?}/.cargo}/bin"

if [[ ! -x "$rustup_bin_dir/rustup" || ! -x "$rustup_bin_dir/cargo" || ! -x "$rustup_bin_dir/rustc" ]]; then
  echo "Rustup's rustup, cargo, and rustc proxies are required in: $rustup_bin_dir" >&2
  echo "Install Rustup from https://rustup.rs and retry." >&2
  exit 2
fi

# Tauri serializes the environment of the outer iOS command and restores it in
# the nested Xcode build. Put Rustup first here so Homebrew cargo/rustc cannot be
# restored later, after the Xcode build phase has selected the target toolchain.
export PATH="$rustup_bin_dir:${PATH:?}"
export OPENPARROT_RUST_TOOLCHAIN="$rust_toolchain"
export RUSTUP_TOOLCHAIN="$rust_toolchain"

if ! rustup run "$rust_toolchain" rustc --version >/dev/null 2>&1; then
  echo "Rust toolchain $rust_toolchain is required for the iOS build." >&2
  echo "Install it with: rustup toolchain install $rust_toolchain" >&2
  exit 2
fi

cd "$tauri_app_dir"
exec npm run tauri -- ios "$@"
