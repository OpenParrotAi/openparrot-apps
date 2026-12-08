# Bundled asset review

`assets.json` is a release gate for files that are copied into the application
outside npm and Cargo package management. `notice_review` may be set to
`complete` only after the exact bundled file and its transitive components have
been inventoried and all required copyright and license notices are present in
the matching directory.

The bundled font families have their original OFL-1.1 text and upstream provenance.
The Excalidraw editor and its asset inventory entry have been removed from the
current distribution. This does not complete any remaining dependency or platform
reviews, and no other review status was changed.

`release-reviews.json` tracks platform dependency sets that the npm/Cargo
collector cannot derive. The Android release currently remains pending until the
exact `releaseRuntimeClasspath` has been inventoried and its required notices are
included. Keep this gate pending when Gradle dependencies change until the new
runtime set has been reviewed.
