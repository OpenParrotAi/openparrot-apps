# Downloads, installation and local builds

Official installers are available on [GitHub Releases](https://github.com/OpenParrotAi/openparrot-apps/releases). Choose the package for your operating system and verify it before installation.

## Platforms and signatures

| Download | Protection and verification |
|---|---|
| Windows x64 NSIS `.exe` | Check the signature policy in the release notes and verify SHA-256 |
| macOS Intel/Apple Silicon `.dmg` | Developer ID signing, notarization and stapled tickets; see [macOS guide](docs/macos-installation.md) |
| Linux x64 `.AppImage` / `.deb` | Currently SHA-256 checksums; no separate package signature |

New releases are currently desktop-only. For older releases, check the version's release notes for an Android APK or a TestFlight invitation. TestFlight builds expire after 90 days. See [MOBILE.md](MOBILE.md) for local mobile builds.

## Verify downloads and install

Download the package and `SHA256SUMS` from the same version. Compare the package hash with its corresponding entry. On Windows in PowerShell:

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath 'C:\Downloads\OpenParrotAI-VERSION-x86_64-pc-windows-gnu.exe'
Get-AuthenticodeSignature -FilePath 'C:\Downloads\OpenParrotAI-VERSION-x86_64-pc-windows-gnu.exe' | Format-List Status, SignerCertificate, TimeStamperCertificate
```

Replace `VERSION`. For a signed release, the status must be `Valid` and the publisher must match. For a release marked unsigned, expect `NotSigned` and verify the checksum. For a completely downloaded asset set on Linux:

```bash
sha256sum -c SHA256SUMS
```

Fish:

```fish
sha256sum -c SHA256SUMS
```


On macOS use `shasum -a 256 -c SHA256SUMS`. Missing files prevent successful verification of the complete set. Checksums alone are not digital publisher signatures. Once verified, run the installer; on macOS copy the app to Applications and follow the linked Gatekeeper checks. Make the Linux AppImage executable and launch it, or install the DEB with your package manager.

The release also includes five platform license archives, `apps-source.tar.gz` and `openparrot-app-release.json`. The catalog identifies supported backend contracts and official download links. The app opens matching downloads; it never installs updates automatically.

## Your own builds

Install Node 24, Rust and the [platform prerequisites](README.md). In the source directory:

```bash
npm ci
npm run check
npm run tauri -- build
```

Fish:

```fish
npm ci
npm run check
npm run tauri -- build
```


For local development, use the unsigned build commands in [README](README.md). To build the Windows NSIS `.exe` installer directly on Linux without a Windows installation, follow [Cross-compiling for Windows on Linux](docs/development.md#cross-compiling-for-windows-on-linux). Device builds use your own development signing team; see [MOBILE.md](MOBILE.md).

OpenParrotAI is [MIT licensed](LICENSE), Copyright (c) 2026 Jens Thirmeyer. Third-party licenses remain applicable; keep LICENSE, NOTICE and platform license archives.
