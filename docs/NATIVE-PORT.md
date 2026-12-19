# Native Android port — spec (not built on this device)

The faithful clone is native Kotlin/Compose (original: AGP 9.5.0, compileSdk 37, targetSdk 36,
minSdk 26, Kotlin/Compose Material3 1.4.0, Hilt 2.60.1, Room 2.8.5, DataStore 1.3.0,
Navigation-Compose 2.10.2, WorkManager 2.12.0, Coroutines 1.11.0, Firebase Auth 25.0.0).
**Not built here**: Termux has no `android-sdk`/`cmdline-tools` package, Google build-tools are
x86_64 ELFs that won't run on arm64, and the host has ~3.7 GiB RAM. Build this on Linux/macOS/Windows x64.

## Module / file layout (clean-room, mirror the recon class names)
```
app/src/main/java/com/autowork/pro/
  AutoPilotApplication.kt        @HiltAndroidApp
  MainActivity.kt                single activity, Splash theme -> Theme.AutoPilot, NavHost
  automation/ AutomationForegroundService.kt (dataSync FGS, WakeLock, notification channels
                autopilot_automation / autopilot_status / autopilot_vpn_channel)
              BootReceiver.kt ScheduleWorker.kt SessionResumeWorker.kt SessionSyncWorker.kt
  data/local/db/ AutoPilotDatabase.kt (v6, migrations) SessionEntity/SessionTabEntity/
                SessionActivityLogEntity/ScheduleEntity/UserEntity/UserSettingsEntity/CachedProxyEntity
                SessionDao/ScheduleDao/UserDao/ProxyCacheDao + embedded config/stats/proxy/root/fingerprint
  data/local/SessionSchedule.kt  (DTO mirroring ScheduleEntity)
  domain/model/ WorkflowStep.kt{id,action,target,value,optional} WorkflowAction.kt (enum below)
  root/         ShizukuShellUserService + IShizukuShellService AIDL (executeCommand/getUid/destroy)
  vpn/          AutoPilotVpnService.kt (BIND_VPN_SERVICE, special-use FGS subtype "vpn")
                AutoPilotOpenVpnEngine.kt  OpenVpnDirectoryProvider.kt WarpAccount.kt VpnPoolRefreshWorker.kt
res/ values/themes.xml (splash #001540, primary #1565C0, bg #F7F9FC, windowLightStatusBar)
     xml/network_security_config.xml (cleartext, system CAs), xml/backup_rules.xml + data_extraction_rules.xml
     (exclude sharedpref/datastore/database; allowBackup=false)
```
Manifest: permissions INTERNET, ACCESS_NETWORK/WIFI_STATE, FOREGROUND_SERVICE(+DATA_SYNC),
POST_NOTIFICATIONS, WAKE_LOCK, RECEIVE_BOOT_COMPLETED, REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
USE_BIOMETRIC, Shizuku `moe.shizuku.manager.permission.API_V23`; activity MainActivity (MAIN/LAUNCHER);
services AutomationForegroundService (dataSync), AutoPilotVpnService + WireGuard GoBackend$VpnService
(android.net.VpnService); receiver BootReceiver (BOOT_COMPLETED/MY_PACKAGE_REPLACED/QUICKBOOT_POWERON);
ShizukuProvider `com.autowork.pro.shizuku`.

## WorkflowAction enum (from recon)
`NAVIGATE(url) CLICK(selector) INPUT_TEXT(selector,text) PRESS_ENTER(selector?) WAIT_TIME(sec)
WAIT_SELECTOR(sel) SMART_SCROLL(px/%/top/bottom) AUTO_CLICK DISMISS_POPUPS EXTRACT_TEXT(sel) RUN_JS(js)`
Each carries label/needsTarget/needsValue/targetHint/valueHint (see web clone `WORKFLOW_ACTIONS`).

## Engines (reuse open-source, do not rebuild from scratch)
- OpenVPN3: integrate `libovpn3.so` + SWIG `net.openvpn.ovpn3` bindings (or the open-source
  OpenVPN-for-Android `com.tim` fork pattern); profile template `# Config for OpenVPN 3 C++ …`
- WireGuard/WARP: `wireguard-android` GoBackend (`libwg-go.so`, Go 1.24.3) for WARP/custom `.conf`;
  kernel `wg`/`wg-quick` only via root/Shizuku
- SOCKS5: `hev-socks5-tunnel` (`libhev-socks5-tunnel.so`, Amnezia `TProxyService`), generated
  `hev-socks5.yml` (tun mtu 8500, 198.18.0.1/32, fdfe:dcba:9876::1, mapdns 198.18.0.2:53 → 198.19.0.0/16)
- TUN verify: probe `1.1.1.1/cdn-cgi/trace`, fail → rotate gateway (score/latency from directory cache)

## Build recipe (off-device x64 host)
```bash
pkg install openjdk-21 jadx apktool aapt2 apksigner d8   # Termux: recon tools (done on this device)
# On a desktop: Android Studio / gradle 9.5+, sdkmanager "platforms;android-36" "build-tools;36.0.0"
./gradlew assembleDebug   # register your OWN Firebase project + signing key; drop the tamper gate
```
Dates/versions above are the original's (META-INF), i.e. a fidelity target, not a requirement —
newer AGP/Kotlin is fine for a clean-room rebuild.

## What the web clone already proves (port these 1:1)
Screen set + copy, session/schedule/VPN state machines, workflow presets/steps, directory &
proxy shapes, backup JSON, settings model. Kotlin data classes map field-for-field from
`docs/RECON-SUMMARY.md` tables.
