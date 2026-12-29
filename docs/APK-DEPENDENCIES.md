# APK dependency plan

## Important architecture decision

The repository has two Android APK modules: a small controller and a separately
installed browser-engine companion. The controller does not download or launch the
desktop Node.js + raw Chromium stack as if it were an Android library. The current
companion uses one Android System WebView worker process per tab behind a private
Binder bridge; a later Chromium-compatible companion can implement the same
contract for full parity.

## First-run download list for the native APK

The APK should show this short English list on first launch:

| Item | Required | Approximate download |
|---|---:|---:|
| AutoPilot APK | Yes | App-specific |
| Android browser engine (Chromium-compatible) | Yes | Varies by engine release and ABI |
| Shizuku | Yes for advanced system-access features | Varies by release; download from the official Shizuku release page |
| Proxy list / credentials | Only when using proxies | User-provided; no fixed size |

**Root is not required** when Shizuku is available and the device permits the requested
operations. The app must explain that Shizuku is a separate app and requires the user
to start it through Wireless Debugging/USB debugging.

The browser engine must be an Android-compatible engine that the app can control. A
normal Google Chrome installation is not sufficient: another APK cannot control Chrome's
tabs or inject the per-tab automation context because of Android app sandboxing.

## Do not ask APK users to download

- Node.js
- npm packages
- desktop Chromium
- Android Studio or Android SDK
- Google login or Google Play Services for authentication

Android System WebView is the smallest practical option when its WebView APIs are enough.
The current companion gives each tab a worker process/data directory, isolates
cookies/localStorage/IndexedDB/cache, applies per-worker HTTP/SOCKS proxy rules
through AndroidX WebKit (including an in-process authenticated relay for
HTTP/SOCKS5 credentials), and applies the selected device profile at WebView and
JavaScript level. It does not yet provide raw-CDP-level system timezone,
WebRTC/network-stack or browser-engine fingerprint controls.
For that final parity, download a signed Android browser-engine companion designed for
AutoPilot. Do not download an arbitrary desktop Chromium archive.

## What the automation agent does

The current agent is a deterministic DOM/heuristic agent, not an external LLM. In an
opened tab it can:

- read visible page text, headings, links, buttons and form controls;
- inspect the DOM and identify relevant `Continue`, `Next`, `Verify`, `Download`,
  `Get file`, `Submit` and similar actions;
- scroll the page and nested scroll containers, wait for timers and selectors, and
  re-scan after the page changes;
- click safe relevant actions, fill inputs, press Enter, submit forms and run custom JS;
- close consent banners, popups and overlays, and remove ad/overlay elements when enabled;
- capture `window.open`/new-tab URLs, follow useful links and reject obvious ad/tracking
  destinations;
- detect countdown text, disabled buttons, meta-refresh and delayed redirects;
- click download/file buttons and follow interstitial download pages;
- detect the configured Main URL, stay there for the selected time, then restart a chain;
- recover from a stuck chain by opening Main URL directly after the configured timeout;
- watch proxy-detection pages and, when `Rotate proxy on` is enabled, replace flagged tabs
  with clean proxies after the detection threshold.

“Read the whole website” means reading the currently opened page's accessible DOM/text;
it does not crawl unrelated pages across the Internet or understand arbitrary content
like a human. The agent must retain safe-click rules and never click payment, purchase,
delete or logout actions automatically.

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
