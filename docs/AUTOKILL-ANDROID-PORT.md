# AutoKill Android port

## Current status

The repository currently contains the working web UI and Node/raw-CDP backend. It does
not yet contain an Android Gradle project or a signed Android browser-engine companion,
so an installable APK cannot be honestly produced from this checkout alone.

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

- Android Gradle project and release signing;
- `EngineInstaller` and signed manifest verification;
- controller ↔ engine Binder/AIDL bridge;
- foreground automation service and notification channel;
- Android `VpnService`/proxy lifecycle;
- Shizuku permission/request flow;
- local session/proxy storage migration;
- native tab monitor and AutoKill workflow screens;
- instrumentation tests on Android 11–15 and ARM64.

The existing web agent behavior is the reference implementation for the native agent:
DOM scan, safe clicks, scrolling, waits/countdowns, popups, downloads, URL Killer
recovery, Main URL stay/restart, and opt-in proxy rotation.
