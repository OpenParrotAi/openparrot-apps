# Mobile end-to-end smoke tests

These Appium tests exercise the packaged Tauri WebView rather than a browser preview.

1. Run `npm ci` in this directory.
2. Install the pinned UiAutomator2 or XCUITest driver with `npm run driver:android` or `npm run driver:ios`.
3. Start Appium with `npm run appium`.
4. Start an emulator/simulator and run one of:

```sh
OPENPARROT_E2E_APP=/absolute/path/to/app-debug.apk npm run smoke:android
OPENPARROT_E2E_APP=/absolute/path/to/OpenParrotAI.app npm run smoke:ios
```

Fish:

```fish
env OPENPARROT_E2E_APP=/absolute/path/to/app-debug.apk npm run smoke:android
env OPENPARROT_E2E_APP=/absolute/path/to/OpenParrotAI.app npm run smoke:ios
```

The smoke test always asks Appium for a full reset, so each session starts from a clean installation. `OPENPARROT_E2E_APP` must be an absolute path on the machine running Appium. A seeded test build can set `OPENPARROT_E2E_AUTHENTICATED=true` to verify the mobile navigation and exclusion of desktop-only destinations.

For a complete authentication smoke, provide a dedicated test account. The test signs in, checks both orientations, terminates and reactivates the application to verify secure-session persistence, confirms the mobile-only navigation surface, and signs out cleanly:

```sh
OPENPARROT_E2E_APP=/absolute/path/to/app-debug.apk \
OPENPARROT_E2E_BASE_URL=https://test.openparrot.example \
OPENPARROT_E2E_EMAIL=mobile-e2e@example.test \
OPENPARROT_E2E_PASSWORD='test-account-password' \
npm run smoke:android
```

Fish:

```fish
env OPENPARROT_E2E_APP=/absolute/path/to/app-debug.apk \
OPENPARROT_E2E_BASE_URL=https://test.openparrot.example \
OPENPARROT_E2E_EMAIL=mobile-e2e@example.test \
OPENPARROT_E2E_PASSWORD='test-account-password' \
npm run smoke:android
```

Keep these values in CI secrets; never commit a test password.

The manual CI smoke jobs also set `OPENPARROT_E2E_REQUIRE_LOGIN=true`, which makes missing or partially configured credentials fail immediately instead of silently falling back to the unauthenticated login-screen check. The harness waits up to 30 seconds for Appium, verifies exactly one phone/tablet navigation surface, rotates the virtual device, restarts the app to check session persistence, and logs out. It is a release smoke test, not a replacement for the full physical-device acceptance checklist in [`../MOBILE.md`](../MOBILE.md).

Validate the harness without launching a device with `npm run check`.

The e2e dependency overrides pin patched versions of `ws`, `glob`, and `minimatch` for the Appium 3 test harness. After changing Appium or an override, run `npm ci --ignore-scripts`, `npm audit --audit-level=high`, and `npm run check` in this directory.
