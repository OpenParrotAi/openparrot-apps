# Mobile development and local builds

The iOS and Android applications are generated from this Tauri project. They share authentication, API transport, DTOs, query logic, validation, and design tokens with desktop while selecting a dedicated `MobileShell` at runtime. Platform-neutral authentication, refresh serialization, endpoint validation, and HTTP operations live in `src-tauri/crates/openparrot-core`; the Tauri host injects native secure storage and exposes thin commands.

Mobile navigation exposes Chats, Personal Vault, Results, Jobs, and Skills on phones and tablets. Notifications and Profile are available in the header. Tasks is hidden on mobile; opening `/tasks` redirects to Chats without deleting any task data. Workflow editing and administrator routes remain desktop-only. A job may still reference an existing workflow through shared server data.

Vault settings uses a gear icon on mobile (desktop shows the icon and label). Mobile file actions use compact icon buttons with accessible labels. When the title, page actions, notifications and profile do not fit on one line, all page actions move to a second row and wrap further if necessary. The header grows with its contents and updates the offsets below it; there is no hidden horizontal action scroller. Notifications and Profile stay on the top row.

All top page-header actions use the borderless Chats style, including create, refresh, back, and file actions. Loading, disabled, and keyboard-focus states remain available. Content and dialog buttons and the chat composer keep their existing appearance. These presentation changes require only an app update; desktop behavior and backend permissions are unchanged.

Mobile drawers (including the chat-session picker) and top notices respect native safe-area insets so close controls stay below the status bar/notch. Compatibility and update notices also keep their side margins in landscape and scroll when longer than the usable screen. The activity drawer retains its existing spacing.

[Build iOS and install it on a test device](#build-ios-and-install-it-on-a-test-device)

## Toolchain

- Node.js 24.15.0+ and `npm ci`
- Rustup with Rust 1.90.0 (the iOS wrapper default; an override requires a compatible toolchain)
- Android Studio, Java 21, Android API 36, and NDK `28.2.13676358`
- Xcode 26 or newer, CocoaPods, and XcodeGen

Install Rust 1.90.0 with `rustup toolchain install 1.90.0` first, then add the required Rust targets:

```sh
rustup target add --toolchain 1.90.0 aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
rustup target add --toolchain 1.90.0 aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
```

Fish:

```fish
rustup target add --toolchain 1.90.0 aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
rustup target add --toolchain 1.90.0 aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
```

The generated projects are committed under `src-tauri/gen/apple` and `src-tauri/gen/android`. Re-run initialization only after changing native project templates:

```sh
npm run tauri:ios -- init --ci
npm run tauri -- android init --ci
```

Fish:

```fish
npm run tauri:ios -- init --ci
npm run tauri -- android init --ci
```

## Build and run

```sh
npm run tauri:ios -- build --debug --target aarch64-sim --no-sign --ci
npm run tauri -- android build --debug --target x86_64 --apk --ci
```

Fish:

```fish
npm run tauri:ios -- build --debug --target aarch64-sim --no-sign --ci
npm run tauri -- android build --debug --target x86_64 --apk --ci
```

The examples target an Apple Silicon iOS simulator and an x86_64 Android emulator. The simulator smoke jobs select `aarch64-sim` versus `x86_64` for iOS and `aarch64` versus `x86_64` for Android from the runner architecture.

## Build iOS and install it on a test device

This guide builds a release version on a Mac and installs it directly on a connected iPhone or iPad. The app appears as **OpenParrotAI Mobile** and uses bundle identifier `ai.openparrot.mobile`. The release build includes the frontend and does not need a running Vite development server. Access to the OpenParrotAI backend is still required.

### 1. Prepare the Mac and project

Install these prerequisites before continuing:

- **Xcode 26 or newer**, on a compatible macOS version, with support for the iOS/iPadOS version on your device. Open Xcode once, accept its license and install the offered iOS components. Under **Xcode → Settings → Locations → Command Line Tools**, select that Xcode installation; standalone Command Line Tools are not enough.
- **Node.js 24.15.0+** with npm, **Rustup**, **CocoaPods** and **XcodeGen**. See [Tauri's prerequisites](https://v2.tauri.app/start/prerequisites/#ios) for installation instructions. The repository's iOS wrapper selects Rust **1.90.0** by default.
- An iPhone or iPad, a USB data cable, an Apple account for signing and credentials for a reachable OpenParrotAI backend.

Open Terminal in the `openparrot-apps` checkout, the directory containing `package.json`. If you are in its parent directory, run `cd openparrot-apps` first. Check the tools, install the pinned frontend dependencies and prepare Rust for a physical device:

Bash/Zsh:

```sh
node --version
npm --version
xcode-select --print-path
xcodebuild -version
pod --version
xcodegen --version
npm ci
rustup toolchain install 1.90.0
rustup target add --toolchain 1.90.0 aarch64-apple-ios
rustup run 1.90.0 rustc --version
rustup target list --installed --toolchain 1.90.0
```

Fish:

```fish
node --version
npm --version
xcode-select --print-path
xcodebuild -version
pod --version
xcodegen --version
npm ci
rustup toolchain install 1.90.0
rustup target add --toolchain 1.90.0 aarch64-apple-ios
rustup run 1.90.0 rustc --version
rustup target list --installed --toolchain 1.90.0
```

Expected results include Node `v24.x`, the selected Xcode's `Contents/Developer` directory, Rust `1.90.0` and target `aarch64-apple-ios`. Resolve missing tools before building. The Apple project is already checked in under `src-tauri/gen/apple`; a normal build does **not** require `ios init` or project regeneration. Android tools and simulator Rust targets are not needed for this device build.

### 2. Connect the device and prepare signing

1. Connect the iPhone or iPad by USB, unlock it and accept **Trust This Computer** on the device. Wait until Xcode's **Window → Devices and Simulators** shows it as available; Xcode may first need to prepare the device or download support components.
2. On iOS/iPadOS 16 and newer, enable **Settings → Privacy & Security → Developer Mode**. Restart and confirm activation when prompted. If the setting is missing, pair the device with Xcode first. See [Apple's Developer Mode instructions](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device).
3. In **Xcode → Settings → Accounts** (or **Apple Accounts**, depending on Xcode), sign in with the Apple account authorized to use the intended signing team.
4. Determine that team's **10-character Team ID**. Paid teams can find it in their Apple developer membership details. For a Personal Team, select the team in Xcode as described in step 3 below and read the resolved **Development Team** value under the target's **Build Settings**. Use an ID such as `ABCDE12345`, not the person's name or the team's display name.
5. Confirm that the team can sign bundle identifier `ai.openparrot.mobile`. A provisioning profile connects the app identifier, signing certificate and permitted test devices. Xcode's automatic signing can create it and register the device when your account has the required permission. If this identifier belongs to another team, use an authorized account for that team; changing the app's identifier requires a coordinated configuration change and is outside this guide.

A free **Personal Team** supports local testing if signing is available for the app identifier. Its provisioning profiles expire after seven days, so rebuild and reinstall when they expire. It also has app and device limits and cannot distribute through TestFlight or the App Store. See [Apple's account and Personal Team limits](https://developer.apple.com/help/account/basics/about-your-developer-account).

The checked-in Xcode project already contains a `DEVELOPMENT_TEAM` value. It is **not automatically your team**. Pass your own Team ID as `APPLE_DEVELOPMENT_TEAM` on every build command below and verify the selected team in Xcode. Do not commit local signing changes, certificates or provisioning profiles.

### 3. Configure Xcode for the first build

Open Xcode through Tauri from `openparrot-apps`, replacing `ABCDE12345` with your Team ID. If you still need to look up a Personal Team's ID, omit the `APPLE_DEVELOPMENT_TEAM` assignment for this first opening, select your team in Xcode and read the value there before running the release wrapper.

Bash/Zsh:

```sh
APPLE_DEVELOPMENT_TEAM="ABCDE12345" \
  npm run tauri:ios -- build --target aarch64 --archive-only --open
```

Fish:

```fish
env APPLE_DEVELOPMENT_TEAM="ABCDE12345" \
  npm run tauri:ios -- build --target aarch64 --archive-only --open
```

Keep the terminal command running while building from this Xcode session. Select target **openparrotai-tauri_iOS**, then **Signing & Capabilities → Automatically manage signing** and the intended **Team**. Resolve any signing errors shown there. Select the connected physical device as the run destination, set **Product → Scheme → Edit Scheme → Run → Build Configuration** to **Release**, then choose **Product → Run** to build, install and launch it. See [Apple's device testing guide](https://developer.apple.com/documentation/Xcode/running-your-app-on-simulated-or-physical-devices).

Do not start a build by merely double-clicking the `.xcodeproj`: Tauri's Rust build phase communicates with the parent CLI process. After this first setup, stop the Xcode run and its Tauri command before using the terminal workflow below.

### 4. Build, transfer and launch from Terminal

List the connected devices, then replace the example Team ID and device name. You can use the **Identifier** printed by `devicectl` instead of the name, which avoids ambiguity when names repeat. Keep the device unlocked.

Bash/Zsh:

```sh
xcrun devicectl list devices
APPLE_DEVELOPMENT_TEAM="ABCDE12345" \
  npm run ios:device:release -- "Jane's iPhone"
```

Fish:

```fish
xcrun devicectl list devices
env APPLE_DEVELOPMENT_TEAM="ABCDE12345" \
  npm run ios:device:release -- "Jane's iPhone"
```

The script runs `tauri:ios build --target aarch64 --archive-only`: it builds the production frontend and optimized Rust, creates a development-signed archive, installs its `.app` using `xcrun devicectl device install app`, and starts `ai.openparrot.mobile`. Wait for installation and launch to finish; a successful compile alone does not confirm installation. No IPA export or TestFlight upload is needed.

The signed application is located here, relative to `openparrot-apps`:

```text
src-tauri/gen/apple/build/openparrotai-tauri_iOS.xcarchive/Products/Applications/OpenParrotAI.app
```

After code changes, repeat the same release command to build and install the updated app. To reinstall an **existing, still valid, device-provisioned archive** without rebuilding, use these commands from `openparrot-apps`:

Bash/Zsh:

```sh
xcrun devicectl device install app --device "Jane's iPhone" \
  "src-tauri/gen/apple/build/openparrotai-tauri_iOS.xcarchive/Products/Applications/OpenParrotAI.app" --timeout 120
xcrun devicectl device process launch --device "Jane's iPhone" \
  --terminate-existing ai.openparrot.mobile --timeout 60
```

Fish:

```fish
xcrun devicectl device install app --device "Jane's iPhone" \
  "src-tauri/gen/apple/build/openparrotai-tauri_iOS.xcarchive/Products/Applications/OpenParrotAI.app" --timeout 120
xcrun devicectl device process launch --device "Jane's iPhone" \
  --terminate-existing ai.openparrot.mobile --timeout 60
```

### 5. Check the installed app

Use this checklist on the physical device; these are manual checks, not a claim that this checkout has passed a hardware test:

- [ ] Installation and launch complete, and **OpenParrotAI Mobile** appears on the device.
- [ ] Enter the backend's **HTTPS** address and sign in with a test account. The address and its certificate must be usable from the device. `localhost` refers to the iPhone/iPad itself, not the Mac. A local backend needs an address reachable from the device, for example through the same network or an appropriate VPN.
- [ ] Open Chats and load data to confirm backend access.
- [ ] Stop any Vite server, close Xcode, disconnect the USB cable, close the app and reopen it from its icon. The release app starts independently of the Mac; backend access is still needed. Check that the session is restored.

### Optional: Debug with hot reload

For development, use a separate Debug session. Keep the device and Mac on a network where the device can reach the Mac's development server, and keep this command running while using **Product → Run** in the Xcode window it opens:

Bash/Zsh:

```sh
APPLE_DEVELOPMENT_TEAM="ABCDE12345" \
  npm run tauri:ios -- dev --open --host
```

Fish:

```fish
env APPLE_DEVELOPMENT_TEAM="ABCDE12345" \
  npm run tauri:ios -- dev --open --host
```

Select **Debug** in the scheme's Run configuration if you previously selected Release. This workflow uses Vite and the host address for hot reload. The release installation above does not need either. The backend URL entered at login must still use HTTPS.

### Troubleshooting

| Symptom | What to check or do |
| --- | --- |
| Device missing, unavailable or installation times out | Unlock it, check the USB data cable and trust prompt, wait for Xcode's device preparation, and check Developer Mode. Verify that Xcode supports the installed iOS/iPadOS version. Run `xcrun devicectl list devices` again and use the exact Identifier. |
| `APPLE_DEVELOPMENT_TEAM must be the 10-character Apple Team ID` | Replace the placeholder with the Team ID, not its display name. The release wrapper rejects an invalid format before building. |
| `No Accounts`, `No profiles for 'ai.openparrot.mobile'` or signing failure | Check the account, Team ID, automatic signing, app-identifier access and device registration in Xcode. A valid-looking ID alone does not grant access. Refresh an expired profile; Personal Team builds require periodic rebuilding and reinstallation. |
| Rust toolchain/target missing, or `can't find crate for std` / `core` | Repeat the Rust installation commands in step 1. Always use `npm run tauri:ios -- ...` or `ios:device:release`; the wrapper puts Rustup ahead of Homebrew Rust. A target installed for a different compiler does not satisfy this build. |
| Tauri's Xcode build phase cannot connect to its parent process | Close the stale session and reopen Xcode through the Tauri command in step 3, keeping that terminal process alive. |
| Build succeeds but `EXPORT FAILED` mentions a missing temporary `-exportOptionsPlist` | Use `ios:device:release`, which skips IPA export and installs the archived `.app`. The repository's CLI 2.11.4 workflow accounts for the upstream [export-options issue](https://github.com/tauri-apps/tauri/issues/14593); see also the [upstream fix](https://github.com/tauri-apps/tauri/pull/14712). |
| App installed but launch reports a locked device | Unlock the device and tap **OpenParrotAI Mobile**, or repeat only the launch command above. |
| App opens but cannot connect or sign in | Check the HTTPS backend address, certificate trust, device network/VPN access and test credentials. Do not use the Mac's `localhost` address on the device. |

If Xcode reports both `Couldn't create workspace arena folder` and `missingTarget(guid: ...)`, check free disk space first (keep at least 15 GiB available). Quit Xcode and Tauri, then remove only this application's `openparrotai-tauri-*` build-cache folder through **Xcode → Settings → Locations → Derived Data**. Restart through Tauri. Do not edit target GUIDs, regenerate the Apple project or use an accidental `Untitled.xcworkspace` to address this cache error.

For an intentionally newer Rust toolchain, set `OPENPARROT_RUST_TOOLCHAIN` to that installed compatible version and install `aarch64-apple-ios` for the same version. Otherwise leave the wrapper's default `1.90.0` in place.

### TestFlight is a separate distribution route

This guide produces a local development-signed release build. TestFlight requires Apple Developer Program membership, distribution signing and submission through App Store Connect. Official downloads and their availability are described in [public releases](../DOWNLOADS.md).

## Browser preview

For browser-only mobile layout work, run the fixtures with an explicit native-environment preview. This is a development aid; production shell selection always comes from the Rust command.

```sh
VITE_OPENPARROT_PREVIEW_SURFACE=mobile npm run dev
```

Fish:

```fish
env VITE_OPENPARROT_PREVIEW_SURFACE=mobile npm run dev
```

Device builds require your own development signing configuration. Mobile uses the identifier `ai.openparrot.mobile`.

## Runtime contract

- Rust returns `AppEnvironment`; the frontend never infers desktop versus mobile from viewport width.
- Within the mobile surface, widths below 768 CSS pixels use bottom navigation and wider layouts use a navigation rail and split workspace layout.
- Authentication tokens and refresh behavior remain in Rust.
- Mobile administrator, skill-management, and workflow-editing capabilities are false and their routes redirect to Chats.
- Notifications poll every 45 seconds while the WebView is active and refresh on focus/resume. APNs/FCM delivery while suspended is not part of this release.
- The application remains online-first. This release does not add an offline synchronization layer.
- Production service origins still require HTTPS. Android debug builds may use cleartext transport only for explicitly configured development endpoints.
- Mobile Markdown export uses the operating system document provider. A generic native share-sheet command is not advertised yet (`shareSheet` is false) and remains part of release hardening.

## Appium smoke tests

The `e2e` package uses Appium's standard WebDriver protocol without an additional client library. See [`e2e/README.md`](../e2e/README.md) for local commands. Use a disposable backend and dedicated test credentials for local smoke tests.

The wrapper exports the selected version as both `OPENPARROT_RUST_TOOLCHAIN` and `RUSTUP_TOOLCHAIN` before Tauri starts. The template and checked-in Xcode project also default to 1.90.0, so the nested build and a direct Xcode build use a compatible compiler.

## Android builds with bounded CI resources

The Android APK CI job prepares a private temporary Gradle home through `scripts/configure-android-ci.py`. It requires the runner-provided `RUNNER_TEMP` and `GITHUB_ENV`, selects a 1024 MiB JVM heap and 768 MiB metaspace, allows one Gradle worker, runs Kotlin inside that JVM and limits Cargo to one build job. The JVM exits explicitly on allocation failure. The CI debug APK keeps Rust line tables for backtraces instead of full type/variable debug information; debug assertions and overflow checks retain their normal debug-profile settings. The settings apply to that CI job; the checked-in Android project settings remain available for normal local builds. No build, SDK, NDK or security check is skipped. A failed build remains a failed job.

The same helper with `--build` runs the required unsigned x86_64 debug APK command. It records selected numeric guest memory/cgroup counters before and after the build, including the change in the guest-wide OOM-kill count when available, and preserves child failures and signal exit codes. Missing counters are reported as unavailable; no process environment, token file or full daemon log is collected. A guest-wide OOM increase helps diagnose memory pressure but does not identify the killed process by itself.

Frontend checks run all Vitest tests with one worker when `CI` is set, keeping full document-editor instances within the same two-CPU budget. Normal local runs retain four workers; assertions and time limits remain unchanged.
