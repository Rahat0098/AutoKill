# AutoPilot 3.1.0 — Recon Summary (evidence)

Source APK (read-only, untouched): `AutoPilot 3.1.0.apk`
SHA-256 `880c48f0dc841391befc6816478d4562a5591fc87ea9d3bc2ad368700cc3258c`, 47,284,151 bytes, 750 entries.

## Identity
- Package `com.autowork.pro`, versionName `3.1.0`, versionCode `5`, minSdk 26, targetSdk 36, compileSdk 37
- AGP 9.5.0, R8 full mode (most app classes obfuscated to `o/*`; `pg-map-id` not shipped)
- Signer: v2 only, 1 signer (declared; REA does not cryptographically verify)
- App class `AutoPilotApplication`, single activity `MainActivity` (MAIN/LAUNCHER), Compose UI, splash navy `#001540`, primary `#1565C0`, bg `#F7F9FC`, font Poppins

## Verdict on JS (rea-js-recon headline)
**No JS framework** (zero .js/.hbc/.html bundles; no Electron/Capacitor/Cordova/Flutter/ReactNative).
There *is* embedded JS: long Kotlin string templates injected into Android WebViews via
`evaluateJavascript` (scroll engine, locator/click engine `__apQueryAllDeep/__apFind` with
CSS/XPath/`text:`/`aria:` support, cookie-consent dismiss, fingerprint-stealth snippet,
user `RUN_JS` custom JS). Our web clone re-implements that *workflow* concept in the browser;
the snippets themselves are not copied.

## Architecture (original)
```
Compose UI (MainActivity, Navigation-Compose) — routes: live_monitor/{sessionId}, tab_detail/{sessionId}/{tabId}
  Hilt DI (AutoPilotApplication)
  ├─ Multi-tab WebView automation engine (AutomationForegroundService, dataSync FGS + WakeLock)
  │    WorkflowStep[] per tab: NAVIGATE CLICK INPUT_TEXT PRESS_ENTER WAIT_TIME WAIT_SELECTOR
  │                            SMART_SCROLL AUTO_CLICK DISMISS_POPUPS EXTRACT_TEXT RUN_JS
  ├─ Room autopilot_local.db (schema v6, MIGRATION_1_2…5_6):
  │    users{uid,email,name,photoUrl,createdAt,lastLogin}
  │    user_settings{userId,theme,defaultTabs,defaultRefreshSec,defaultScrollSec,preferredProxyCountry}
  │    sessions{id,userId,url,status,createdAt,updatedAt,lastHeartbeat + embedded config/stats/proxy/root/fingerprint}
  │    session_tabs{tabId,sessionId,tabIndex,url,userAgent,status,refreshCount,scrollCount,lastRefresh,startedAt,error}
  │    schedules{id,userId,url,extraUrls,tabCount,refreshSec,scrollSec,modeName,randomizeIntervals,
  │              enableSpoofing,enableProxy,customJs,workflowJson,hour,minute,daily,enabled,createdAt,
  │              daysOfWeek,lastRunAt,desktopMode,browserMode,autoClick}
  │    session_activity_logs{label,message,timestamp}
  │    cached_proxies{host,port,country,protocol,failureCount,isAlive,lastChecked,latencyMs}
  ├─ DataStore autopilot_prefs (active_session_id, vpn_provider_mode, custom_wg_config, warp_account_json, …)
  ├─ WorkManager: ScheduleWorker, SessionSyncWorker, SessionResumeWorker, VpnPoolRefreshWorker
  ├─ FirebaseAuth only (Google Credential Manager → browser fallback; no Firestore/RTDB SDK, no ads, no billing)
  └─ VPN layer (AutoPilotVpnService, BIND_VPN_SERVICE, special-use FGS "vpn"):
       OpenVPN3  → libovpn3.so (SWIG net.openvpn.ovpn3) + pie_openvpn.* exec helper
       SOCKS5    → hev-socks5.yml (mtu 8500, ipv4 198.18.0.1, mapdns 198.18.0.2:53) → libhev-socks5-tunnel.so
       WireGuard → libwg-go.so (GoBackend) / libwg.so+libwg-quick.so via root/Shizuku shell
       Root/Shizuku: IShizukuShellService.executeCommand (fingerprint/Android-ID/timezone spoofing, Magisk checks)
```
No paywall/billing found. Boot recovery via `BootReceiver` (BOOT_COMPLETED/MY_PACKAGE_REPLACED/QUICKBOOT_POWERON).

## Workflow (main path)
Splash → onboarding gate (VPN consent, battery exemption, notifications, Shizuku/root status)
→ Google sign-in → Home stats → New Automation (URL(s), tabs, refresh/scroll intervals,
browser mode, workflow preset/steps ≥1 required, custom JS, proxy/VPN country+mode)
→ optional VPN connect (Off→Connecting→Verifying→Active, egress-IP verify, rotate on failure)
→ Start session (multi-tab WebViews, refresh/scroll/workflow loop, heartbeat+activity log in Room)
→ Live Monitor / Tab Detail → Pause/Resume/Stop; Schedules via WorkManager; backup export `autopilot-backup.json`.

## Toolchain installed on this device for recon
`pkg install openjdk-21 jadx` (JADX CLI 1.5.7 works on Termux arm64 even though REA's own
JADX/apktool providers report `unsupported_host`). Decompiled output kept **only** in
`autopilot-clone/recon/jadx-src/` as a local reference — clone code was written clean-room
from the specs above, not copied from it. REA Ghidra/IDA/Kuna remain unavailable on android/arm64.
