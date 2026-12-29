# AutoKill

Multi-tab browser automation app: a vanilla-JS web UI plus a Node backend that drives real
Chromium over raw CDP (one isolated `BrowserContext` per tab, optional per-tab SOCKS5/HTTP
proxy, per-tab device fingerprint, workflow steps, schedules, live monitor).

Clean-room reimplementation of `com.autowork.pro` from REA + JADX recon evidence (no original
code copied). See `docs/` for the recon write-ups.

## Layout

| Path | What |
|---|---|
| `web/` | The UI (vanilla HTML/CSS/JS, `localStorage`). `app.js` holds the views **and the automation engine** (timers, sessions, proxy vault, device catalogue, spoofing). |
| `backend/` | Node server: static web serving + API + Chromium CDP driver (`chromium.js`), SOCKS helpers (`socks.js`), store (`db.js`). |
| `docs/` | Recon summary, backend contract notes, native port spec, and `MEMORY-LOG.md` (project history / decisions). |
| `tests/` | Python UI test suites (drive the real app in Chromium) + fixtures (`http_status_srv.py`, `auth_socks_real.cjs`, `ensure_servers.sh`). |
| `android/` | AutoKill controller APK plus the separately installable browser-engine companion and Binder bridge. |

## Run

```bash
cd backend
./start.sh            # watchdog, http://127.0.0.1:8787
npm start             # no watchdog
npm test              # backend assertions (API + real Chromium)
node test-e2e.mjs     # jsdom UI E2E against the running backend
```

Then open `http://localhost:8787` in a browser.

Environment variables: `PORT` (default 8787), `CHROMIUM_PATH` (override the browser binary),
`CHROMIUM_MAX_PAGES` (default 10).

## UI tests (`tests/`)

The suites drive the app inside a real Chromium page and assert on the live DOM/state.

```bash
./tests/ensure_servers.sh          # backend :8787, status server :8791, SOCKS fixture :18099
python3 tests/ui_no_sessions_test.py
python3 tests/ui_stale_state_test.py
python3 tests/ui_proxy_fix_test.py
python3 tests/ui_proxy_failover_test.py
python3 tests/ui_refresh_target_test.py
python3 tests/ui_timing_ui_test.py
python3 tests/ui_recover_test.py
python3 tests/ui_race_guard_test.py
python3 tests/ui_vault_test.py
python3 tests/ui_icon_test.py
python3 tests/ui_check_icon_test.py
```

They use **test-only dummy credentials**; no real proxy logins are stored in this repo.

The web clone uses a local device profile and does not require Google or email sign-in.
The native APK dependency plan is documented in [`docs/APK-DEPENDENCIES.md`](docs/APK-DEPENDENCIES.md).

## Android APKs

The Android project is under `android/`. It now builds two APKs:

- `:engine:assembleDebug` — `com.autokill.engine`, the isolated browser-engine
  companion with a signature-protected Binder bridge.
- `:app:assembleDebug` — `com.autokill.app`, the controller and shared UI.

On a desktop build machine:

```bash
cd android
gradle wrapper --gradle-version 8.7
./gradlew assembleDebug
```

Install the engine before the controller, using the same signing key for both:

```bash
adb install -r engine/build/outputs/apk/debug/engine-debug.apk
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

The companion currently uses Android System WebView with one worker process and
data directory per tab (up to eight tabs). Cookies, localStorage, IndexedDB,
cache, permissions and service-worker data are therefore not shared between
live tabs. Each tab also receives its own device profile (UA, viewport, DPR,
platform, locale, timezone and JS fingerprint overrides), navigation,
JavaScript evaluation, DOM click/scroll, typing/key events, downloads/new-tab
events and screenshots.
Unauthenticated HTTP/SOCKS proxy override is applied per worker process;
credentialed HTTP/SOCKS5 proxies use a per-worker authenticated relay.

### Build from a phone with GitHub Actions

No PC is required. Push to `main` automatically starts `.github/workflows/build-apk.yml`.
From the GitHub mobile app or browser, open **Actions → Build AutoKill APK → Run workflow**
and select `main`. When it finishes, open the run, scroll to **Artifacts**, download
`AutoKill-debug-apk`, extract the ZIP and install `engine-debug.apk` first, then
`app-debug.apk` on Android.

## Behaviour that must not regress

- **Refresh always re-opens the configured target URL.** Each tab keeps a fixed `targetUrl`
  (`tabTarget()`); a smart-link redirect only updates `t.url` for display. Manual navigation
  (address bar / link click) updates `targetUrl`.
- **Proxy Vault never overwrites a working login.** Bulk import keeps existing logins and
  adds different credentials for the same `host:port` as a separate entry;
  `px-restore` dedupes by `host:port|username|password`.
- **Dead proxies rotate automatically.** Proxy connection errors mark the Vault entry failed
  and switch the tab to another proxy; only when nothing is left does the tab fall back to the
  local IP (with a warning).
- **Exact intervals.** Refresh/scroll timers fire at the configured seconds (no randomization)
  and are re-anchored after each action completes.
- **Three workflow modes** (`config.mode`): `Manual step` (user-built steps only, no built-ins),
  `AI automation` (DOM heuristic human-like scan/scroll/download + popup close + ad click ~8s
  before refresh), and `URL Killer` (Main URL + stay timer; no refresh/scroll timers — scored
  path discovery, ad/overlay blocking, countdown/meta-refresh handling, `window.open` capture,
  download buttons and stuck-recovery direct jump to Main URL, then restart chain).
- **Proxy controls**: automation exposes only `Per-tab proxy` and `Rotate proxy on`. Rotation is
  opt-in and replaces flagged tabs together after 60% of active tabs are detected; each tab's
  proxy timezone is applied inside its isolated browser context (CDP timezone override plus
  pre-document `Date`/`Intl`/locale alignment), without changing the phone's global timezone.
- **Stale state is sanitized on load.** `RUNNING`/`PAUSED` sessions become `STOPPED`, stale
  `LOADING` tabs become `IDLE`, runtime flags and timers are cleared.
- **UI conventions.** English strings only, no visible "Chromium" wording, Lucide SVG icons
  (`LI(name)` + `LUCIDE_PATHS`) instead of emoji, monochrome liquid-glass theme.

## Device catalogue

`MOBILE_DEVICES` (30 profiles) and `DESKTOP_DEVICES` (3) in `web/app.js`: UA, model, OS,
Chrome version, chipset, DPR, resolution, cores, RAM, touch, GPU, platform, vendor and
language are internally consistent per profile. Spoofing covers UA/UA-CH, viewport, DPR,
platform, languages, `Intl` locale, hardware concurrency, device memory, screen, WebGL vendor
and canvas noise. It does not defeat every fingerprinting technique.

## Honest limits

- Free/shared proxies die often; a proxy that passes the Vault test can still time out under
  a full page load. The app rotates away from failing ones.
- Real Android `VpnService` tunnels, native WebView injection and Shizuku/root shell commands
  are native-only — spec in `docs/NATIVE-PORT.md`.
- Auth is a local stub; there is no server-side user database.
