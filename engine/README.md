# AutoKill browser-engine release

The controller APK reads `manifest.json` from this directory after a signed
Android-compatible companion engine is published. Do not put a desktop Chromium
binary here.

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
      "sha256": "64-lowercase-hex-characters................................"
    }
  ]
}
```

Before publishing `manifest.json`, replace the example URL and hash with a real
signed companion APK and publish the certificate digest used by the controller
to verify the package. The current APK shell deliberately falls back to the
GitHub Releases page while this companion is not published.
