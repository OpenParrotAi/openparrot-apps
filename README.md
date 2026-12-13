# OpenParrot — Desktop and Mobile Apps

**Your AI assistants, knowledge and workflows in one workspace.**

[Website](https://www.openparrot.ai) · [Documentation](https://docs.openparrot.ai) · [Downloads](https://github.com/OpenParrotAi/openparrot-apps/releases) · [Backend](https://github.com/OpenParrotAi/openparrot-backend)

## What is OpenParrot?

OpenParrot is a self-hosted AI assistant platform. Work with different agents, organize conversations into projects, keep knowledge in your Personal Vault and automate recurring work with tasks, jobs and workflows. You choose the model providers and the integrations your backend may use.

This repository contains the **desktop and mobile apps**, built with Tauri, Rust and React. The apps connect to an [OpenParrot backend](https://github.com/OpenParrotAi/openparrot-backend), where agents and workflows run. Closing the app does not cancel backend work.

## Why OpenParrot?

- **One workspace:** bring conversations, knowledge and recurring work together.
- **Your deployment:** connect to a backend you operate or one provided by your organization.
- **Your models:** use the local or hosted model providers configured by your administrator.
- **Across devices:** desktop apps for Linux, macOS and Windows, plus mobile apps for Android and iOS. Features differ by platform; see the [mobile guide](MOBILE.md).

## Key capabilities

| Capability | What you can do |
| --- | --- |
| Agents and chats | Use assigned assistants and keep multiple conversations per agent. |
| Projects | Group chats across agents and retrieve linked Vault knowledge; text search also works without an embedding model. |
| Personal Vault | Manage Markdown notes and pictures; export notes as Markdown, Word or PDF on desktop. |
| Tasks, jobs and workflows | Start work, schedule jobs and build workflows with delegated agents; manage workflows and results on desktop. |
| Skills and integrations | Use configured skills, built-in tools and administrator-approved MCP integrations. |
| Account and usage | View usage and costs, adjust language and appearance, and manage your account. |

## Getting started on Linux

You need a running backend and an account. To run your own backend on the same Linux computer, follow the [backend quickstart](https://github.com/OpenParrotAi/openparrot-backend#run-locally-on-linux).

### 1. Download and install

On Ubuntu/Debian **x64**, download the `.deb` package and `SHA256SUMS` for the **same release** from [GitHub Releases](https://github.com/OpenParrotAi/openparrot-apps/releases). Open a terminal in that download directory. Replace `VERSION` below with the downloaded version:

Bash:

```bash
APP_VERSION=VERSION
APP_PACKAGE="OpenParrotAI-${APP_VERSION}-x86_64-unknown-linux-gnu.deb"
sha256sum --check --strict <(
  awk -v file="$APP_PACKAGE" '
    $2 == file || $2 == "*" file { print; found=1 }
    END { if (!found) exit 1 }
  ' SHA256SUMS
) &&
  sudo apt install "./$APP_PACKAGE"
```

Fish:

```fish
set APP_VERSION VERSION
set APP_PACKAGE "OpenParrotAI-$APP_VERSION-x86_64-unknown-linux-gnu.deb"
sha256sum --check --strict (awk -v file="$APP_PACKAGE" '
  $2 == file || $2 == "*" file { print; found=1 }
  END { if (!found) exit 1 }
' SHA256SUMS | psub)
and sudo apt install "./$APP_PACKAGE"
```

Continue only if verification reports **OK** for that package. Choose the example for your shell, **Bash** or **Fish**. Checksums detect mismatches; Linux packages currently have no separate publisher signature. See [downloads and verification](DOWNLOADS.md) for other platforms and release contents.

Alternatively, download the matching `.AppImage`, verify its own entry in `SHA256SUMS` using only the checksum command above with `APP_PACKAGE` set to that filename (omit the DEB installation command), then run:

Bash:

```bash
chmod +x "$APP_PACKAGE"
"./$APP_PACKAGE"
```

Fish:

```fish
chmod +x "$APP_PACKAGE"
"./$APP_PACKAGE"
```

### 2. Connect and sign in

Launch **OpenParrotAI** from your application menu. Enter the backend address supplied by your operator and sign in with your account.

For the backend Home quickstart, use **`https://openparrot.home.arpa`**. First make that hostname resolve to the backend computer and trust its `openparrot-home-ca.crt` certificate on this device. The [Home certificate guide](docs/usage.md#home-deployment-certificate) covers Linux, macOS and Windows. Obtain the CA only from a deployment you control or an operator you trust, then fully quit and reopen the app.

For a new deployment, sign in with the administrator email and generated bootstrap password from `home/.env`, change the password and configure a provider, model and agent as described in the [backend quickstart](https://github.com/OpenParrotAi/openparrot-backend#run-locally-on-linux). Normal users receive their account from the operator. Remote connections require valid HTTPS; HTTP is accepted only for loopback addresses.

## Build on Ubuntu

The following example uses Ubuntu 24.04 with a desktop session. Install Git, Node.js **24.15 or newer within Node 24**, and a rustup-managed Rust toolchain **1.90 or newer**. Check with `node --version`, `rustc --version` and `cargo --version`. Install the native prerequisites:

Bash:

```bash
sudo apt update
sudo apt install git build-essential curl wget file pkg-config libssl-dev \
  libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libsecret-1-dev

git clone https://github.com/OpenParrotAi/openparrot-apps.git
cd openparrot-apps
npm ci
npm run tauri -- dev
```

Fish:

```fish
sudo apt update
sudo apt install git build-essential curl wget file pkg-config libssl-dev \
  libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libsecret-1-dev

git clone https://github.com/OpenParrotAi/openparrot-apps.git
cd openparrot-apps
npm ci
npm run tauri -- dev
```

Tauri starts the frontend development server automatically. Connect the development app to your backend as above. After stopping it with Ctrl+C, build a DEB package with:

Bash:

```bash
npm run tauri -- build --bundles deb
```

Fish:

```fish
npm run tauri -- build --bundles deb
```

The package is written below `src-tauri/target/release/bundle/deb/`. Local desktop builds need no release signing keys. You can also cross-compile the Windows NSIS `.exe` installer directly on Ubuntu without a Windows installation; see [development and checks](docs/development.md#cross-compiling-for-windows-on-linux) for step-by-step instructions, other platforms and [mobile builds](MOBILE.md) for Android/iOS. Running only `npm run dev` in a browser uses local fixtures; it is a UI preview. Tauri uses the native backend connection.

## Documentation

The full project documentation is at **[docs.openparrot.ai](https://docs.openparrot.ai)**. Repository guides are also available with each source version:

- [Documentation index](docs/README.md) · [Using the app](docs/usage.md)
- [Projects](docs/projects.md) · [Chats](docs/chat-sessions.md) · [Usage and costs](docs/statistics-costs.md)
- [Architecture](docs/architecture.md) · [Security](docs/security.md)
- [Connection recovery](docs/backend-connection.md) · [Session recovery](docs/client-hardening.md)
- [Downloads](DOWNLOADS.md) · [Release notes](RELEASE-NOTES.md)

## Feedback and participation

Report bugs and suggest features through [GitHub Issues](https://github.com/OpenParrotAi/openparrot-apps/issues). Read the [feedback guide](CONTRIBUTING.md), including private vulnerability reporting. Pull requests are currently not accepted; you may fork, modify and redistribute the code under its license.

## License

Original project code is licensed under [MIT](LICENSE), Copyright © 2026 Jens Thirmeyer. Commercial use is permitted. Dependencies retain their own licenses; see [NOTICE](NOTICE) and the [third-party information](third-party/README.md).
