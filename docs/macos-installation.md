# macOS installation and verification

Download the DMG for your Mac (Intel or Apple Silicon) and `SHA256SUMS` from [Downloads](../DOWNLOADS.md). Compare the checksum, open the DMG and drag OpenParrotAI to Applications. Keep Gatekeeper enabled. Installation requires no developer certificates or signing keys.

```bash
codesign --verify --deep --strict /Applications/OpenParrotAI.app
spctl --assess --type execute --verbose=4 /Applications/OpenParrotAI.app
xcrun stapler validate /Applications/OpenParrotAI.app
```

Fish:

```fish
codesign --verify --deep --strict /Applications/OpenParrotAI.app
spctl --assess --type execute --verbose=4 /Applications/OpenParrotAI.app
xcrun stapler validate /Applications/OpenParrotAI.app
```

Gatekeeper should accept the app as `Notarized Developer ID`; signature verification must succeed. If the signature is invalid or the download is damaged, download it again from the official release page. Do not disable protection. Launch the app, connect to your HTTPS backend, sign in and check session restoration after restarting. A private backend CA additionally requires the [certificate setup](../README.md). For local builds, see [README](../README.md).

If Personal Vault export closes the app before the save dialog appears, install the current rebuilt app and repeat the checks above. Open a note, choose **Export**, then Markdown, Word or PDF, and select the destination. The sandbox allows access to the files you explicitly select; no general access to your folders is required. Canceling export leaves the note unchanged. If an export still closes the app, report the app and macOS versions and whether the save dialog appeared.
