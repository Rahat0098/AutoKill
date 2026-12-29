# AutoKill Android port

## Current status

The repository contains the working web UI and Node/raw-CDP backend plus an Android
controller and a separately installable `com.autokill.engine` companion foundation.
Both debug APKs build from `android/`. The companion is not yet a published,
release-signed Chromium engine; its current implementation uses one Android System
WebView worker process and data directory per tab.

## Selected architecture

Use two Android packages:

1. `com.autokill.app` — small AutoKill controller APK.
2. `com.autokill.engine` — signed Android Chromium-compatible companion engine,
   downloaded on first run and updated independently.

The controller must never download an arbitrary desktop Chromium archive. The companion
must expose a private, authenticated Binder/AIDL or local-socket bridge with operations
equivalent to the current raw-CDP backend:

- create/close isolated browser context;
- open/navigate a page;
- evaluate JavaScript and read DOM/text;
- click, type, press keys and scroll;
- report popup/new-tab and download events;
- set UA, viewport, locale and per-tab timezone before navigation;
- attach one SOCKS5/HTTP proxy per context;
- capture screenshots and page status;
- stop and clean all page data.

## Controller first-run flow

The APK displays a compact English dependency screen:

```text
Required Downloads

AutoKill Browser Engine   Required
Shizuku                   Required for advanced access
Proxy credentials         Optional

Total size: <calculated from signed metadata>
[Download]
```

The engine manifest must be fetched over HTTPS from an allowlisted domain and include
version, Android ABI, size, SHA-256 and signing-certificate digest. The APK verifies
the hash and package signature before handing control to the engine. Android's normal
package installer confirmation remains required; silent installation is not assumed.

## Native modules still to implement

- release signing and publication of the companion engine;
- replacement of the System WebView backend with a Chromium-compatible engine
  when full CDP fingerprint controls are required;
- foreground automation service and notification channel;
- Android `VpnService`/proxy lifecycle;
- Shizuku permission/request flow;
- local session/proxy storage migration;
- native tab monitor and AutoKill workflow screens;
- instrumentation tests on Android 11–15 and ARM64.

## Implemented companion bridge

The current bridge preserves the `/v1/chromium/*` contract used by `web/app.js`.
The controller binds to the signature-protected `EngineService` and routes these
operations into the engine process:

- open/close/navigate isolated tab instance (one worker process/data directory);
  cookies, localStorage, IndexedDB, cache, permissions and service-worker data
  are not shared between live tabs;
- per-tab UA, viewport/DPR, platform, locale/timezone and JS fingerprint
  identity derived from the selected device profile;
- evaluate JavaScript and read page text;
- DOM-safe coordinate click, scroll, type and key actions;
- reload/back/forward;
- JPEG screenshot capture;
- queued download and new-tab event records.
- per-worker HTTP/SOCKS proxy override through AndroidX WebKit, including a
  localhost authenticated relay for username/password HTTP/SOCKS5 proxies.

The controller's shared WebView UI automatically uses this bridge when the
companion is connected; desktop browsers continue using the existing HTTP/CDP
backend unchanged.

The existing web agent behavior is the reference implementation for the native agent:
DOM scan, safe clicks, scrolling, waits/countdowns, popups, downloads, URL Killer
recovery, Main URL stay/restart, and opt-in proxy rotation.
