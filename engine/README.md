# AutoKill browser-engine companion

The controller APK reads `manifest.json` from this directory after a release-signed
Android-compatible companion engine is published. Do not put a desktop Chromium
binary here.

The source companion is `android/engine/` and builds as package
`com.autokill.engine`. It currently hosts up to eight isolated Android System
WebView worker processes (one data directory per tab, isolating cookies,
localStorage, IndexedDB and cache), applies unauthenticated HTTP/SOCKS proxy
rules per worker (with a localhost relay for credentials), and exposes the
Binder contract used by `com.autokill.app`:

```bash
cd android
./gradlew :engine:assembleDebug
```

For local testing, install `engine/build/outputs/apk/debug/engine-debug.apk`
before `app/build/outputs/apk/debug/app-debug.apk`. Both APKs must use the same
signing certificate because the Binder service is signature-protected.

Required manifest shape:

```json
{
  "schema": 1,
  "package": "com.autokill.engine",
  "releases": [
    {
      "abi": "arm64-v8a",
      "version": "1.0.0",
      "url": "https://downloads.example.com/autokill-engine-arm64-v8a.apk",
      "size": 12345678,
      "sha256": "64-lowercase-hex-characters................................",
      "certificateSha256": "64-lowercase-hex-certificate-digest..................."
    }
  ]
}
```

Before publishing `manifest.json`, replace the example URL, hash and certificate
digest with a real release-signed companion APK. The controller verifies the
downloaded bytes, package name and signing certificate before opening Android's
package installer. The current APK shell deliberately falls back to the GitHub
Releases page while this companion is not published.
