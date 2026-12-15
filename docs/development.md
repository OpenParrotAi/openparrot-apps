# Development and local checks

## Development

Install Git, Node.js 24.15.0 or newer within Node 24, and a rustup-managed Rust toolchain at version 1.90 or newer. Verify the toolchain with `node --version`, `rustc --version` and `cargo --version`.

- **macOS** requires Xcode with Command Line Tools.
- **Windows** requires Microsoft C++ Build Tools, the Windows SDK and WebView2. See [Tauri's Windows prerequisites](https://v2.tauri.app/start/prerequisites/#windows).
- **Linux** requires native dependencies. On Ubuntu 24.04, install them with the commands below. For other distributions, see [Tauri's Linux prerequisites](https://v2.tauri.app/start/prerequisites/#linux) and install the development package for `libsecret` as well.

```sh
sudo apt update
sudo apt install git build-essential curl wget file pkg-config libssl-dev \
  libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libsecret-1-dev
```

Local desktop builds need no release signing keys. For Android and iOS, see [mobile development](../MOBILE.md).

If `rustup target add` reports `toolchain 'system' does not support components`, your active toolchain is a custom/system installation. On macOS, install the rustup-managed stable toolchain and select its proxies for the current terminal before running Cargo or Tauri. The locked dependencies require Rust 1.90 or newer; the older 1.88 toolchain is insufficient. These commands leave the global default unchanged.

```bash
rustup toolchain install stable --profile minimal
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:$PATH"
export RUSTUP_TOOLCHAIN=stable
rustup target add --toolchain stable aarch64-apple-darwin x86_64-apple-darwin
cargo --version
rustc --version
```

Fish:

```fish
rustup toolchain install stable --profile minimal
set -l rustup_bin "$HOME/.cargo/bin"
if set -q CARGO_HOME
    set rustup_bin "$CARGO_HOME/bin"
end
set -gx PATH "$rustup_bin" $PATH
set -gx RUSTUP_TOOLCHAIN stable
rustup target add --toolchain stable aarch64-apple-darwin x86_64-apple-darwin
cargo --version
rustc --version
```

Run `npm run build` first to produce the frontend output required by the notice check. For desktop distribution, run `python3 scripts/publication/notices.py apps --desktop` to check shared, Windows, macOS, and Linux reviews. Run the command without `--desktop` to check all platforms.

The check reports missing upstream license files and unfinished bundled-asset or platform dependency reviews separately. Either causes a nonzero exit status. Distribute the notice output only after the check succeeds.

For signed macOS packages, the signing helper decodes provisioning profiles in its temporary signing keychain. Tauri imports the same Developer ID certificate into a separate temporary keychain and uses it explicitly for signing. The build account needs access to its own keychain directory, and macOS must trust the Apple Developer ID certificate chain.

For an iPhone or iPad test device, follow [Build iOS and install it on a test device](../MOBILE.md#build-ios-and-install-it-on-a-test-device).

Clone the repository, install dependencies and start the app:

```bash
git clone https://github.com/OpenParrotAi/openparrot-apps.git
cd openparrot-apps
npm ci
npm run check
npm run tauri -- dev
```

Fish:

```fish
git clone https://github.com/OpenParrotAi/openparrot-apps.git
cd openparrot-apps
npm ci
npm run check
npm run tauri -- dev
```

Tauri starts the frontend development server automatically. [Connect the development app to your backend](../DOWNLOADS.md#connect-to-a-backend). Running `npm run dev` in a regular browser activates explicit local fixtures. Running inside Tauri always uses the native IPC adapter. Components never invoke Tauri directly; all calls pass through `src/lib/ipc.ts` and can be replaced with `createMockApi` in tests.

Dependencies in the app and `e2e` are pinned to exact versions; their `.npmrc` files also set `save-exact=true`. Use `npm ci` to reproduce each lockfile. `npm run lint` uses Biome 2.6.3, while TypeScript 7 performs type checking during the build. Formatting and import sorting are disabled. The migrated rules preserve the previous errors and warnings where Biome has equivalents; effect-dependency checks remain warnings. Experimental React Compiler diagnostics are additional warnings, not build blockers. Biome does not fully reproduce the former ESLint rules for invalid regular expressions, unexpected multiline expressions and triple-slash references; the TypeScript build remains required. Test-local component definitions and intentional empty test callbacks are excluded from the corresponding Biome factory/empty-block checks.

The mobile test tools keep Appium 3.9.0 and override its `@appium/support` glob dependency to 14.0.2 and `readdir-glob`'s minimatch dependency to 11.0.8. These overrides address [canceled traversal continuing in the background](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) and [excessive pattern preprocessing](https://github.com/advisories/GHSA-g3hv-75wg-m249). Keep them until upstream dependencies select patched versions. After changing them, run `npm ci --prefix e2e --ignore-scripts`, `npm run check --prefix e2e` and `npm audit --prefix e2e --audit-level=high`. The checks cover Appium file matching, archive exclusions, traversal cancellation and bounded pattern preprocessing without launching a mobile device. Run these Node tests separately from the frontend Vitest suite; `npm run check` does not include them.

### Build desktop packages

Stop the development app and run the command for your platform:

| Platform | Command |
| --- | --- |
| Linux (DEB) | `npm run tauri -- build --bundles deb` |
| Linux (AppImage) | `npm run tauri -- build --bundles appimage` |
| macOS (DMG) | `npm run tauri -- build --bundles dmg` |
| Windows (NSIS installer) | `npm run tauri -- build --bundles nsis` |

Find the packages under `src-tauri/target/release/bundle/`. To build the Windows installer on Linux, follow the [cross-compilation guide below](#cross-compiling-for-windows-on-linux).

## Checks

The Rust dependency floor check requires `serde_json` 1.0.157 or newer for RustSec advisories RUSTSEC-2026-0649, RUSTSEC-2026-0650, and RUSTSEC-2026-0659. Run `python3 -m unittest discover -s scripts/publication/tests -p test_rust_security_lock.py` after updating the Rust lockfile.

The npm audit exit status reflects vulnerabilities rated High or Critical. CI attaches the full JSON reports for the app and E2E dependencies, including Low and Moderate findings.

Shell examples may include Bash and Fish variants. An automatic pairing check is not required; review the commands for the shell you use. Application tests and security checks remain required.

Rust checks also require the `rustfmt` and `clippy` components for the selected toolchain. Verify them with `cargo fmt --version` and `cargo clippy --version` before starting the checks. If either is missing from your local toolchain, install it with `rustup component add rustfmt clippy`.

The session regression tests use a local mock server. The logout-during-login check waits for the login request and releases its response only after logout has finished; it also covers a delayed compatibility probe. Request-arrival timeouts are bounded diagnostics, not a sleep used to order session changes. A response from the previous session must still be rejected and must not be saved to the vault.

```bash
npm run lint
npm test
npm run build
npm audit --audit-level=high
npm ci --prefix e2e --ignore-scripts
npm run check --prefix e2e
npm audit --prefix e2e --audit-level=high
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --workspace --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --workspace --locked
npm run bindings:check
npm run tauri -- build --debug --no-bundle
```

Fish:

```fish
npm run lint
npm test
npm run build
npm audit --audit-level=high
npm ci --prefix e2e --ignore-scripts
npm run check --prefix e2e
npm audit --prefix e2e --audit-level=high
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --workspace --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --workspace --locked
npm run bindings:check
npm run tauri -- build --debug --no-bundle
```

See [MOBILE.md](../MOBILE.md) for mobile setup, architecture, build commands, known limitations, and native release validation status.

## Cross-compiling for Windows on Linux

You can build a complete Windows x64 NSIS `.exe` installer directly on Ubuntu 24.04 (or Debian-compatible Linux) without a Windows machine or license. The build uses the open-source MinGW-w64 toolchain (`x86_64-pc-windows-gnu`), `makensis`, and `osslsigncode`.

1. Install the Linux cross-compilation tools and add the Rust Windows GNU target:

```bash
sudo apt update
sudo apt install binutils-mingw-w64-x86-64 gcc-mingw-w64-x86-64-win32 \
  g++-mingw-w64-x86-64-win32 nsis osslsigncode
rustup target add x86_64-pc-windows-gnu
```

Fish:

```fish
sudo apt update
sudo apt install binutils-mingw-w64-x86-64 gcc-mingw-w64-x86-64-win32 \
  g++-mingw-w64-x86-64-win32 nsis osslsigncode
rustup target add x86_64-pc-windows-gnu
```

2. Verify the toolchain and cache the checksum-pinned Tauri NSIS helper plugin (`nsis_tauri_utils.dll` v0.5.3):

```bash
bash scripts/check-windows-cross-toolchain.sh --download-nsis-plugin
```

Fish:

```fish
bash scripts/check-windows-cross-toolchain.sh --download-nsis-plugin
```

3. Install dependencies, run the frontend checks and production PDF proof, collect desktop license notices, and package the Windows NSIS installer:

```bash
npm ci
npm run check
python3 -B scripts/publication/pdf_runtime.py --distribution
python3 scripts/publication/notices.py apps --desktop
python3 scripts/publication/desktop.py prepare --target x86_64-pc-windows-gnu
npm run tauri -- build --target x86_64-pc-windows-gnu --bundles nsis --config src-tauri/tauri.release.conf.json
python3 scripts/publication/desktop.py collect --target x86_64-pc-windows-gnu
```

Fish:

```fish
npm ci
npm run check
python3 -B scripts/publication/pdf_runtime.py --distribution
python3 scripts/publication/notices.py apps --desktop
python3 scripts/publication/desktop.py prepare --target x86_64-pc-windows-gnu
npm run tauri -- build --target x86_64-pc-windows-gnu --bundles nsis --config src-tauri/tauri.release.conf.json
python3 scripts/publication/desktop.py collect --target x86_64-pc-windows-gnu
```

The verified installer is copied to `release-assets/OpenParrotAI-<version>-x86_64-pc-windows-gnu.exe` alongside `third-party-licenses-x86_64-pc-windows-gnu.tar.gz`.

During `collect`, `desktop.py` automatically verifies:
- **PE DLL imports (`x86_64-w64-mingw32-objdump -p`)**: confirms that `openparrotai-tauri.exe` links `libgcc` statically and imports only allowlisted Windows system DLLs plus the bundled `WebView2Loader.dll` (rejecting external MinGW runtime DLLs such as `libgcc_s_seh-1.dll` or `libwinpthread-1.dll`).
- **Authenticode policy (`osslsigncode verify`)**: enforces `NotSigned` (zero embedded PE certificate table) when `windowsSigning` in `release.json` is `"unsigned"`, or cryptographic Authenticode validity (`Valid`) when `"signed"`.
- **WebView2 runtime**: the NSIS installer uses `downloadBootstrapper`, reusing the WebView2 runtime preinstalled on Windows 10 and Windows 11 and downloading Microsoft's bootstrapper on the target computer only if WebView2 is absent. Native Windows/WebView2 runtime testing remains a separate check on a Windows test device.

Frontend tests run with Vitest. The separate E2E tooling compatibility checks use Node’s test runner (`npm run check --prefix e2e`); they test file search and cancellation without starting a device session.

## Fixed Roboto PDF runtime

The application imports `third-party/pdf-runtime-roboto/generated/runtime.mjs`.
It is built from pdfmake 0.3.13, PDFKit 0.20.2 and fontkit 2.0.4 with esbuild
0.28.2. Use Node 24.15 or newer within major 24 and the root lockfile. Buffer
6.0.3 and Events 3.3.0 are explicit build inputs; base64-js 1.5.1 and ieee754
1.2.1 are locked transitives. No existing package version is upgraded.

```bash
npm ci --ignore-scripts
npm run check:pdf-runtime
npm run test:pdf-runtime
npm run build
python3 -B scripts/publication/pdf_runtime.py --distribution
```

Fish:

```fish
npm ci --ignore-scripts
npm run check:pdf-runtime
npm run test:pdf-runtime
npm run build
python3 -B scripts/publication/pdf_runtime.py --distribution
```

`npm run build:pdf-runtime` intentionally regenerates the artifacts, but refuses
changed upstream input hashes or an incomplete license catalog. Run it after
updating the root `package-lock.json`, including app-version-only updates,
because the manifest records the hash of the complete lockfile. Never update
`inputs.json` simply to make a check pass. The manifest binds package
integrities, original source and source-map hashes, the one executable source
transformation, fonts, licenses and output bytes. Paths are relative and no
build time is recorded. The missing xmldoc TypeScript map content is supplied
verbatim from its fixed original npm Git commit; executable code is unchanged.

Only the four existing Roboto TTFs and their DFLT/Latin/Greek/Cyrillic script
tables are allowed. TTF shaping, GSUB/GPOS, kerning, ligatures and subsetting
remain available. WOFF2 and Indic/Universal shapers are outside this profile.
Legacy decorators use `experimentalDecorators=true` and
`useDefineForClassFields=false`. Only the unused `encodingExists` import is
removed, after verifying its exact original source hash. The virtual filesystem
and the upstream empty SAX stream fallback are narrowly bound; Buffer stays
lexical, network access stays denied and no global Node polyfills are installed.
The renderer's public type and 100 MiB output limit remain unchanged.

`DEPENDENCIES.json` and `notices/` preserve all included component notices,
including browser helpers and nested upstream notices. Production builds record
the actual module graph and every program/map/HTML asset in
`dist/pdf-runtime-proof.json`; collection requires both this proof and the
complete fixed source-map inventory. Missing evidence, changed files, symlinks
and legacy PDF bundles fail. The historical Brotli notice review stays pending;
only proven absence from this exact distribution makes it inapplicable. All
build packages, including DFA/Brotli, remain in dependency audits and the SBOM.

`node scripts/test-pdf-runtime-browser.cjs` uses the separately supplied
Playwright Core through `OPENPARROT_PLAYWRIGHT_MODULE` and, if needed, a Chromium executable through `OPENPARROT_CHROMIUM_PATH`. Neither is an application dependency. Its reference program is loaded
only from the integrity-bound installed build input, never from a product
fixture. It compares the actual renderer and normalizes only PDF dates and
document IDs. It covers all note blocks, all four fonts, Unicode, PNG/JPEG,
missing images and multiple pages, plus rejected images/fonts/network access.
Native Windows/WebView acceptance remains a separate check.

## Removed drawing editor

Excalidraw is not part of this source/build profile. Do not restore its old
component, HTML bundle, isolated package tree, asset entry or build scripts when
integrating PDF changes. Existing `.excalidraw` filenames and historical notes
are allowed; they do not introduce an editor. The file view offers metadata and
ordinary byte-preserving download as described in [usage](usage.md). The CSP
retains `frame-src: 'none'`. No user files are migrated or removed.

The PDF verifier checks this removal invariant together with the full module,
source-map and byte inventories. Unexpected secondary HTML programs and editor
modules fail even when renamed in the output inventory. Security audits scan
the root and E2E locks; the removed editor no longer has a separate build or
audit tree. Shared root dependencies and all PDF build inputs remain scanned.
The Windows build check must create and verify production evidence before
collecting notices. Native Windows/WebView acceptance remains separate.

The PDF compiler matches both native Windows backslashes and POSIX slashes for its hash-bound Fontkit transformation. Both forms must select the same source files; the runtime bytes remain fixed. Rebuild and verify the production proof before collecting Windows notices.

The PDF browser comparison follows CreationDate/ModDate references from the PDF metadata dictionary and normalizes only those dates and the trailer document IDs. Dates in document content remain part of the byte comparison. Missing or ambiguous metadata references fail the comparison. Build the frontend before collecting dependency notices: the collector requires the actual production module graph.
