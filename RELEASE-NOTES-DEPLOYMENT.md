# Deployment Release Notes

## [0.9.10]

- Fixed a release attachment lookup error when preparing verified installers for publication.
- Includes the Linux-built Windows x64 NSIS installer (`OpenParrotAI-<version>-x86_64-pc-windows-gnu.exe`) and automated verification checks from 0.9.9.

## [0.9.9]

- Build and verify the Windows x64 NSIS installer (`OpenParrotAI-<version>-x86_64-pc-windows-gnu.exe`) directly on Linux with automated DLL dependency and Authenticode signature checks.

## [0.9.8]

- Check that the release runner can sign macOS code before building the installers.

## [0.9.7]

- Fixed how the macOS release build locates the certificate used to sign the downloadable installers.
- Corrected the release configuration so the desktop downloads can be prepared for distribution.

## [0.9.6]

- Fixed a certificate lookup error when signing macOS installers.
- Includes the macOS provisioning-profile and desktop JSON parser fixes from the previous release candidates.

## [0.9.5]

- Fixed a keychain error when preparing signed macOS installers.
- Includes the desktop JSON parser security fixes from the 0.9.4 candidate.

## [0.9.4]

- Applied security fixes to the desktop app’s JSON parser.

## [0.9.3]

- First official release
- App pull requests start the five platform builds after their security checks pass. Successful checks then trigger a merge check for that revision.
- Addressed a cleanup error that could mark macOS desktop and iOS simulator builds as failed.
- The security scan log omits the stack trace from an intentionally triggered page error in a test.
- Applied security updates to the app's HTML sanitizer, navigation library, and mobile test dependencies.
- Fixed an intermittent failure in the desktop frontend build checks.
- This release provides downloads for Windows, macOS, and Linux. Android and iOS distribution is paused.
