# Bundled asset review

`assets.json` is a release gate for files that are copied into the application
outside npm and Cargo package management. `notice_review` may be set to
`complete` only after the exact bundled file and its transitive components have
been inventoried and all required copyright and license notices are present in
the matching directory.

The bundled font families have their original OFL-1.1 text and upstream provenance.
For Windows x64 cross-compiled NSIS installers (`x86_64-pc-windows-gnu`), `assets.json`
also records the statically linked MinGW-w64 runtime notices, the GCC Runtime Library
Exception 3.1, the NSIS installer stub notices, and the pinned `nsis_tauri_utils`
helper plugin license.
The Excalidraw editor and its asset inventory entry have been removed from the
current distribution. This does not complete any remaining dependency or platform
reviews, and no other review status was changed.

`release-reviews.json` tracks platform dependency sets that the npm/Cargo
collector cannot derive. The Android release uses the universal Gradle flavor
with only the ARM64 ABI. After a Tauri Android build generates its Gradle
includes, run the dependency report from `src-tauri/gen/android`.

```bash
./gradlew -PabiList=arm64-v8a -ParchList=arm64 -PtargetList=aarch64 \
  :app:dependencies --configuration universalReleaseRuntimeClasspath
```

Keep the Android review pending until the resolved runtime artifacts have
been inventoried and their required upstream notices are included. Repeat the
review when the runtime dependencies change.
