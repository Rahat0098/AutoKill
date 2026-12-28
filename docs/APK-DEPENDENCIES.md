# APK dependency plan

## Important architecture decision

The current repository is a web clone, not an Android Gradle project. A small Android
APK cannot download and launch the desktop Node.js + raw Chromium stack as if it were
an Android library. For the native APK, use Android System WebView (or a separately
packaged Android browser engine) and keep the Node backend on a server or replace it
with native Kotlin services.

## First-run download list for the native APK

The APK should show this short English list on first launch:

| Item | Required | Approximate download |
|---|---:|---:|
| AutoPilot APK | Yes | App-specific |
| Android System WebView | Yes, normally pre-installed | Varies by device; update from Google Play |
| Shizuku | Yes for advanced system-access features | Varies by release; download from the official Shizuku release page |
| Proxy list / credentials | Only when using proxies | User-provided; no fixed size |

**Root is not required** when Shizuku is available and the device permits the requested
operations. The app must explain that Shizuku is a separate app and requires the user
to start it through Wireless Debugging/USB debugging.

## Do not ask APK users to download

- Node.js
- npm packages
- desktop Chromium
- Android Studio or Android SDK
- Google login or Google Play Services for authentication

Android System WebView is the preferred engine because it is already maintained by the
device/Google Play system. Bundling Chromium would make the APK much larger. A true
Chromium-based APK requires an Android-compatible engine such as GeckoView or a native
WebView build, not the desktop binary used by this repository.

## Download screen rules

The native first-run screen should:

1. Show the short English list and a calculated total only for items with a known
   downloadable artifact.
2. Read the latest version and size from a trusted release endpoint or Google Play.
3. Use one `Download` button per missing item and verify the package/signature before
   installation.
4. Never silently install APKs from arbitrary URLs.
5. Re-check installed versions on every launch and show `Installed`, `Update`, or
   `Download`.

Download size is not a permanent constant: WebView and Shizuku sizes change by release
and device ABI. The APK must calculate the total from the current metadata instead of
hard-coding a misleading MB number.
