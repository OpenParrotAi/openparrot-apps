# Release Notes

## [0.9.10]

- Read staged release attachments in a single request so release handoff succeeds without duplicate attachment pagination errors.
- Includes the Linux-hosted Windows x64 NSIS cross-compilation (`x86_64-pc-windows-gnu`), PE DLL import verification, and third-party notice updates from 0.9.9.

## [0.9.9]

- Cross-compile Windows x64 NSIS installers (`x86_64-pc-windows-gnu`) on Linux with MinGW-w64, verify allowlisted PE DLL imports and Authenticode signatures with `osslsigncode`, and include MinGW-w64, GCC runtime exception, and NSIS third-party notices.

## [0.9.8]

- Check Developer ID signing on a freshly compiled macOS executable and classify signing failures without exposing keychain paths or credentials.

## [0.9.7]

- Sign macOS release bundles with the Developer ID certificate fingerprint and the same temporary keychain used to validate the provisioning profile. Check signing access before compiling the app.
- Advance the shared mobile build number required to stage the desktop-only release.

## [0.9.6]

- Let Tauri import the validated Developer ID certificate into its signing keychain so `codesign` can locate the private key.
- Includes the macOS provisioning-profile and desktop JSON parser fixes from the previous release candidates.

## [0.9.5]

- Decode macOS provisioning profiles in the build's temporary signing keychain so the release account can sign and verify the app using its own keychain.
- Includes the `serde_json` security update from the 0.9.4 candidate.

## [0.9.4]

- Update `serde_json` to 1.0.157 for RUSTSEC-2026-0649, RUSTSEC-2026-0650, and RUSTSEC-2026-0659.

## [0.9.3]

- First official release
- Run the unsigned Linux, macOS, Windows, Android, and iOS pull request builds after the required security scan. Attempt a merge of the checked revision after all required checks pass. The merge check can also be started manually.
- Use the runner's Rustup directly for macOS desktop and iOS CI to avoid an action cleanup failure. Desktop CI uses stable Rust, and iOS CI uses Rust 1.90.0 with both simulator targets.
- Assert the expected error in the page error boundary test through React's caught-error callback to keep its stack trace out of the security scan log.
- Update DOMPurify and React Router to address security advisories. Pin patched `ws`, `glob`, and `minimatch` versions for the Appium 3 mobile test harness.
- Stabilize the desktop context menu test by waiting for the app environment to be applied before dispatching a right click.
- Pause Android and iOS builds and distribution. Validate desktop builds in pull requests and ship desktop packages only.
